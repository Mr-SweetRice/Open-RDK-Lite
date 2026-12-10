use crate::wire::{self, Config, Decoder};
use std::{
    io::{Read, Write},
    net::{Ipv4Addr, SocketAddr, SocketAddrV4, TcpStream, UdpSocket},
    sync::{
        atomic::{AtomicBool, Ordering},
        mpsc::{self, Receiver, RecvTimeoutError, SyncSender},
        Arc,
    },
    thread,
    time::{Duration, Instant},
};

const TCP_PORT: u16 = 42192;
const UDP_PORT: u16 = 42193;

pub enum Endpoint {
    Usb(String),
    Wifi { host: String, key: String },
}

trait Transport: Read + Write + Send {}
impl<T: Read + Write + Send> Transport for T {}

fn discover(closing: &AtomicBool) -> Result<Ipv4Addr, String> {
    let socket = UdpSocket::bind((Ipv4Addr::UNSPECIFIED, 0)).map_err(|err| err.to_string())?;
    socket.set_broadcast(true).map_err(|err| err.to_string())?;
    socket
        .set_read_timeout(Some(Duration::from_millis(100)))
        .map_err(|err| err.to_string())?;
    let target = (Ipv4Addr::BROADCAST, UDP_PORT);
    let deadline = Instant::now() + Duration::from_millis(750);
    let mut next_probe = Instant::now();
    let mut found = None;
    let mut response = [0; 64];
    while Instant::now() < deadline && !closing.load(Ordering::Acquire) {
        if Instant::now() >= next_probe {
            socket
                .send_to(b"RDK-LITE DISCOVER 1", target)
                .map_err(|err| err.to_string())?;
            next_probe = Instant::now() + Duration::from_millis(250);
        }
        match socket.recv_from(&mut response) {
            Ok((size, SocketAddr::V4(peer)))
                if &response[..size] == b"RDK-LITE TUNER 1" && peer.port() == UDP_PORT =>
            {
                if found.is_some_and(|first| first != *peer.ip()) {
                    return Err("Há mais de um ESP32 na rede. Informe o IP da placa.".into());
                }
                found = Some(*peer.ip());
            }
            Ok(_) => {}
            Err(err)
                if matches!(
                    err.kind(),
                    std::io::ErrorKind::WouldBlock
                        | std::io::ErrorKind::TimedOut
                        | std::io::ErrorKind::Interrupted
                ) => {}
            Err(err) => return Err(err.to_string()),
        }
    }
    found.ok_or_else(|| "Nenhuma placa encontrada. Confira a rede ou informe o IP.".into())
}

const COMMAND_TIMEOUT: Duration = Duration::from_millis(200);

#[derive(Clone, Copy, Debug)]
pub enum Kind {
    Poll,
    ReadConfig,
    Apply(Config),
    Save,
    Run,
    RunPwm(bool),
    Stop,
    Zero,
    Console,
    WifiRead,
    WifiStatus,
    WifiSave,
    WifiKey,
    NameRead,
    NameSave,
}

pub struct Request {
    pub kind: Kind,
    pub command: String,
}

pub fn command_label(command: &str) -> &str {
    if command.starts_with("WIFI SET ") {
        "WIFI SET [oculto]"
    } else if command.starts_with("NET AUTH ") {
        "NET AUTH [oculto]"
    } else {
        command
    }
}

pub enum Event {
    Ready(Config),
    Reply(Request, String),
    Offline(String),
}

pub struct Link {
    tx: SyncSender<Request>,
    pub events: Receiver<Event>,
    closing: Arc<AtomicBool>,
}

impl Link {
    pub fn open(endpoint: Endpoint, context: eframe::egui::Context) -> Self {
        let (tx, requests) = mpsc::sync_channel(1);
        let (out, events) = mpsc::channel();
        let closing = Arc::new(AtomicBool::new(false));
        let worker_closing = closing.clone();
        thread::spawn(move || {
            let emit = |event| {
                let _ = out.send(event);
                context.request_repaint();
            };
            if let Err(error) = run(endpoint, requests, &worker_closing, &emit) {
                emit(Event::Offline(error));
            }
        });
        Self {
            tx,
            events,
            closing,
        }
    }

    pub fn send(&self, kind: Kind, command: String) -> bool {
        self.tx.try_send(Request { kind, command }).is_ok()
    }
}

impl Drop for Link {
    fn drop(&mut self) {
        self.closing.store(true, Ordering::Release);
    }
}

struct Session {
    port: Box<dyn Transport>,
    network: bool,
    decoder: Decoder,
    sequence: u32,
}

impl Session {
    fn request(&mut self, command: &str) -> Result<String, String> {
        self.sequence = (self.sequence + 1) & 0x00ff_ffff;
        let data = wire::frame(command, self.sequence).ok_or("Comando inválido")?;
        let deadline = Instant::now()
            + if command.starts_with("WIFI SET ") {
                Duration::from_secs(2)
            } else {
                COMMAND_TIMEOUT
            };
        self.port.write_all(&data).map_err(|e| e.to_string())?;
        let mut bytes = [0; 256];
        while Instant::now() < deadline {
            match self.port.read(&mut bytes) {
                Ok(0) if self.network => return Err("Conexão Wi-Fi encerrada".into()),
                Ok(size) => {
                    if let Some(reply) = self.decoder.feed(&bytes[..size], self.sequence) {
                        return Ok(reply);
                    }
                }
                Err(e)
                    if matches!(
                        e.kind(),
                        std::io::ErrorKind::TimedOut
                            | std::io::ErrorKind::Interrupted
                            | std::io::ErrorKind::WouldBlock
                    ) => {}
                Err(e) => return Err(e.to_string()),
            }
        }
        Err(format!("Sem resposta a {}", command_label(command)))
    }
}

fn run(
    endpoint: Endpoint,
    requests: Receiver<Request>,
    closing: &AtomicBool,
    emit: &impl Fn(Event),
) -> Result<(), String> {
    let (port, key): (Box<dyn Transport>, Option<String>) = match endpoint {
        Endpoint::Usb(name) => {
            let serial = serialport::new(&name, wire::BAUD)
                .timeout(Duration::from_millis(15))
                .open()
                .map_err(|e| format!("{name} — {e}"))?;
            (Box::new(serial), None)
        }
        Endpoint::Wifi { host, key } => {
            let ip = if host.trim().is_empty() {
                discover(closing)?
            } else {
                host.trim()
                    .parse()
                    .map_err(|_| "Digite um endereço IPv4 válido")?
            };
            let address = SocketAddrV4::new(ip, TCP_PORT);
            let stream = TcpStream::connect_timeout(&address.into(), Duration::from_millis(800))
                .map_err(|e| format!("{address} — {e}"))?;
            stream.set_nodelay(true).map_err(|e| e.to_string())?;
            stream
                .set_read_timeout(Some(Duration::from_millis(25)))
                .map_err(|e| e.to_string())?;
            stream
                .set_write_timeout(Some(COMMAND_TIMEOUT))
                .map_err(|e| e.to_string())?;
            (Box::new(stream), Some(key))
        }
    };
    let mut session = Session {
        port,
        network: key.is_some(),
        decoder: Decoder::default(),
        sequence: 0,
    };
    if let Some(key) = key {
        if !matches!(
            session.request(&format!("NET AUTH {key}")).as_deref(),
            Ok("OK")
        ) {
            return Err("A placa recusou a chave de controle ou não respondeu".into());
        }
    }
    let mut initial = None;
    for _ in 0..8 {
        if closing.load(Ordering::Acquire) {
            return Ok(());
        }
        if let Ok(reply) = session.request("TUNE GETCFG4") {
            initial = Config::parse(&reply);
            if initial.is_none() {
                initial = session
                    .request("TUNE GETCFG3")
                    .ok()
                    .and_then(|reply| Config::parse(&reply));
            }
            if initial.is_none() {
                initial = session
                    .request("TUNE GETCFG2")
                    .ok()
                    .and_then(|reply| Config::parse(&reply));
            }
            if initial.is_none() {
                initial = session
                    .request("TUNE GETCFG")
                    .ok()
                    .and_then(|reply| Config::parse(&reply));
            }
            if initial.is_some() {
                break;
            }
        }
    }
    let config = initial.ok_or("Firmware de ajuste não identificado na porta selecionada")?;
    if session.request("TUNE STOP")? != "OK" {
        return Err("A placa não confirmou a parada inicial".into());
    }
    emit(Event::Ready(config));

    let mut direct_pwm = false;
    let result = loop {
        if closing.load(Ordering::Acquire) {
            break Ok(());
        }
        match requests.recv_timeout(Duration::from_millis(30)) {
            Ok(req) if !closing.load(Ordering::Acquire) => {
                // The legacy raw PWM command expires unless regular serial traffic is received.
                if direct_pwm && matches!(req.kind, Kind::Poll) {
                    match session.request("GET ENCODERS") {
                        Ok(reply) if reply.starts_with("ENC,") => {}
                        Ok(reply) => break Err(format!("Falha na supervisão do PWM: {reply}")),
                        Err(error) => break Err(error),
                    }
                }
                match session.request(&req.command) {
                    Ok(reply) => {
                        if reply == "OK" {
                            match req.kind {
                                Kind::RunPwm(active) => direct_pwm = active,
                                Kind::Run | Kind::Stop => direct_pwm = false,
                                Kind::Console
                                    if [
                                        "SET MOTORS ",
                                        "SET OUT ",
                                        "CLR OUT",
                                        "TUNE STOP",
                                        "TUNE RUN ",
                                    ]
                                    .iter()
                                    .any(|p| req.command.starts_with(p)) =>
                                {
                                    direct_pwm = false
                                }
                                _ => {}
                            }
                        }
                        emit(Event::Reply(req, reply));
                    }
                    Err(error) => break Err(error),
                }
            }
            Ok(_) | Err(RecvTimeoutError::Disconnected) => break Ok(()),
            Err(RecvTimeoutError::Timeout) => {}
        }
    };
    let _ = session.request("TUNE STOP");
    result
}

#[cfg(test)]
mod tests {
    use super::*;
    use crate::wire::Sample;

    #[test]
    #[ignore = "requires the ESP32-S3 with the tuner firmware connected over USB"]
    fn connected_board_replies_to_all_four_channels() {
        let name = std::env::var("RDK_TEST_PORT").expect("set RDK_TEST_PORT");
        check_board(Endpoint::Usb(name));
    }

    #[test]
    #[ignore = "requires the ESP32-S3 on the same Wi-Fi network"]
    fn discovered_board_replies_over_wifi() {
        let path = std::env::var_os("RDK_TEST_WIFI_KEY_FILE").expect("set RDK_TEST_WIFI_KEY_FILE");
        let key = std::fs::read_to_string(path).expect("read key file");
        check_board(Endpoint::Wifi {
            host: String::new(),
            key: key.trim().into(),
        });
    }

    fn check_board(endpoint: Endpoint) {
        let link = Link::open(endpoint, eframe::egui::Context::default());
        match link.events.recv_timeout(Duration::from_secs(4)).unwrap() {
            Event::Ready(config) => assert!(config.limit > 0),
            Event::Offline(error) => panic!("{error}"),
            Event::Reply(..) => panic!("received a reply before the connection was ready"),
        }
        for motor in 1..=4 {
            assert!(link.send(Kind::Poll, format!("TUNE POLL {motor}")));
            match link.events.recv_timeout(Duration::from_secs(1)).unwrap() {
                Event::Reply(_, reply) => {
                    let sample = Sample::parse(&reply).unwrap();
                    assert_eq!(sample.motor, motor);
                    assert_eq!(sample.mode, 0);
                    assert_eq!(sample.pwm, 0);
                }
                _ => panic!("no telemetry for M{motor}"),
            }
        }
    }
}

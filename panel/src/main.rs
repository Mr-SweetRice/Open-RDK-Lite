#![cfg_attr(target_os = "windows", windows_subsystem = "windows")]

mod link;
mod wifi;
mod wire;

use eframe::egui::{self, Color32, RichText, Ui};
use egui_plot::{Legend, Line, Plot};
use link::{command_label, Endpoint, Event, Kind, Link};
use std::{
    collections::VecDeque,
    time::{Duration, Instant},
};
use wire::{Config, Gains, Mode, Sample, ALL_MOTORS, MAX_COUNTS_PER_REV};

const GREEN: Color32 = Color32::from_rgb(93, 224, 177);
const GOLD: Color32 = Color32::from_rgb(250, 186, 104);
const MUTED: Color32 = Color32::from_rgb(154, 174, 190);
const RED: Color32 = Color32::from_rgb(254, 136, 126);
const POLL: Duration = Duration::from_millis(50);
const HISTORY_MS: u64 = 20_000;

#[derive(Clone, Copy, Default)]
enum EncoderCalibration {
    #[default]
    Ready,
    Measuring(Sample),
    Measured(u64),
}

struct Bench {
    ports: Vec<String>,
    port: String,
    wifi: bool,
    wifi_host: String,
    wifi_key: String,
    wifi_setup: wifi::Setup,
    link: Option<Link>,
    settings: Option<Config>,
    applied: Option<Config>,
    sample: Option<Sample>,
    status: String,
    motor: i32,
    mode: Mode,
    target: f64,
    next_poll: Instant,
    busy: bool,
    stop: bool,
    queue: Option<(Kind, String)>,
    history: VecDeque<Sample>,
    calibration_open: bool,
    calibration_turns: u32,
    calibration: EncoderCalibration,
    console: bool,
    command: String,
    log: VecDeque<String>,
}

impl Bench {
    fn new() -> Self {
        let mut app = Self {
            ports: vec![],
            port: String::new(),
            wifi: true,
            wifi_host: String::new(),
            wifi_key: std::env::current_exe()
                .ok()
                .and_then(|path| {
                    std::fs::read_to_string(path.with_file_name("open-rdk-tuner.wifi-key")).ok()
                })
                .map(|key| key.trim().to_owned())
                .unwrap_or_default(),
            wifi_setup: wifi::Setup::default(),
            link: None,
            settings: None,
            applied: None,
            sample: None,
            status: "Desconectado".into(),
            motor: 1,
            mode: Mode::Speed,
            target: 0.0,
            next_poll: Instant::now(),
            busy: false,
            stop: false,
            queue: None,
            history: VecDeque::new(),
            calibration_open: false,
            calibration_turns: 1,
            calibration: EncoderCalibration::Ready,
            console: false,
            command: "GET INFO".into(),
            log: VecDeque::new(),
        };
        app.refresh_ports();
        app
    }

    fn refresh_ports(&mut self) {
        match serialport::available_ports() {
            Ok(ports) => {
                self.ports = ports.into_iter().map(|p| p.port_name).collect();
                self.ports.sort();
                if !self.ports.contains(&self.port) {
                    self.port = self.ports.first().cloned().unwrap_or_default();
                }
            }
            Err(err) => self.note(format!("Falha ao listar portas — {err}")),
        }
    }

    fn note(&mut self, entry: impl Into<String>) {
        if self.log.len() == 100 {
            self.log.pop_front();
        }
        self.log.push_back(entry.into());
    }

    fn set_config(&mut self, config: Config) {
        self.settings = Some(config);
        self.applied = Some(config);
    }

    fn close(&mut self, status: String) {
        self.link.take();
        self.busy = false;
        self.stop = false;
        self.queue = None;
        self.sample = None;
        self.calibration_open = false;
        self.calibration = EncoderCalibration::Ready;
        self.settings = None;
        self.applied = None;
        self.wifi_setup = wifi::Setup {
            open: self.wifi_setup.open,
            ..Default::default()
        };
        self.status = status;
    }

    fn send_later(&mut self, kind: Kind, command: impl Into<String>) {
        if self.settings.is_some() && !self.stop && self.queue.is_none() {
            self.queue = Some((kind, command.into()));
        }
    }

    fn stop_now(&mut self) {
        self.queue = None;
        if self.settings.is_some() {
            self.stop = true;
        }
    }

    fn process_link(&mut self) {
        while let Some(event) = self
            .link
            .as_ref()
            .and_then(|link| link.events.try_recv().ok())
        {
            match event {
                Event::Ready(config) => {
                    self.set_config(config);
                    self.status = if self.wifi {
                        "Wi-Fi conectado"
                    } else {
                        "USB conectado"
                    }
                    .into();
                    self.next_poll = Instant::now();
                    if !self.wifi {
                        self.send_later(Kind::WifiKey, "GET WIFI KEY");
                    }
                }
                Event::Offline(error) => {
                    self.note(&error);
                    self.close(format!("Desconectado · {error}"));
                }
                Event::Reply(req, reply) => {
                    self.busy = false;
                    if self.handle_wifi_reply(req.kind, &reply) {
                        continue;
                    }
                    if !matches!(req.kind, Kind::Poll) || reply.starts_with("ERR") {
                        self.note(format!("> {}", command_label(&req.command)));
                        if req.command != "GET WIFI KEY" {
                            self.note(format!("< {reply}"));
                        }
                    }
                    if reply.starts_with("ERR") {
                        self.status = match reply.as_str() {
                            "ERR BUSY" => "Pare os motores e aguarde o PWM zerar".into(),
                            "ERR CPR" => "Aplique as contagens por volta antes de rodar".into(),
                            "ERR NVS" => "Falha ao gravar a configuração na placa".into(),
                            _ => format!("Comando recusado · {reply}"),
                        };
                        continue;
                    }
                    match req.kind {
                        Kind::Poll => {
                            if let Some(sample) = Sample::parse(&reply) {
                                self.add_sample(sample);
                            }
                        }
                        Kind::ReadConfig => {
                            if let Some(config) = Config::parse(&reply) {
                                self.set_config(config);
                                self.status = "Configuração lida da placa".into();
                            }
                        }
                        Kind::Apply(config) if reply == "OK" => {
                            self.applied = Some(config);
                            self.history.clear();
                            self.sample = None;
                            self.calibration = EncoderCalibration::Ready;
                            self.status = "Configuração aplicada. Use Gravar na placa para manter após reiniciar.".into();
                        }
                        Kind::Save if reply == "OK" => {
                            self.status = "Configuração salva na placa".into()
                        }
                        Kind::Run if reply == "OK" => self.status = "Referência enviada".into(),
                        Kind::RunPwm(_) if reply == "OK" => self.status = "PWM enviado".into(),
                        Kind::Stop if reply == "OK" => self.status = "Parada confirmada".into(),
                        Kind::Zero if reply == "OK" => {
                            self.history.clear();
                            self.status = "Posição zerada".into();
                        }
                        Kind::Console
                            if req.command.starts_with("TUNE CFG ")
                                || req.command.starts_with("TUNE CFG2 ")
                                || req.command.starts_with("TUNE CFG3 ")
                                || req.command.starts_with("TUNE CFG4 ") =>
                        {
                            if let Some(config) = self.applied {
                                self.send_later(Kind::ReadConfig, config.read_command());
                            }
                        }
                        _ => {}
                    }
                }
            }
        }

        if self.busy || self.settings.is_none() {
            return;
        }
        let Some(link) = self.link.as_ref() else {
            return;
        };
        if self.stop {
            self.busy = link.send(Kind::Stop, "TUNE STOP".into());
            if self.busy {
                self.stop = false;
            }
        } else if let Some((kind, command)) = self.queue.take() {
            self.busy = link.send(kind, command);
        } else if self.wifi_setup.open
            && self.wifi_setup.name_message.is_empty()
            && !self.wifi_setup.name_loaded
        {
            self.busy = link.send(Kind::NameRead, "CONTROLLER NAME GET".into());
        } else if self.wifi_setup.open && !self.wifi && self.wifi_setup.network_status.is_empty() {
            self.busy = link.send(Kind::WifiRead, wifi::READ.into());
        } else if !self.wifi
            && self.wifi_setup.open
            && self
                .wifi_setup
                .next_status
                .is_some_and(|next| Instant::now() >= next)
        {
            self.busy = link.send(Kind::WifiStatus, wifi::READ.into());
            self.wifi_setup.next_status = Some(Instant::now() + Duration::from_secs(1));
        } else if Instant::now() >= self.next_poll {
            self.busy = link.send(Kind::Poll, format!("TUNE POLL {}", self.motor));
            self.next_poll = Instant::now() + POLL;
        }
    }

    fn handle_wifi_reply(&mut self, kind: Kind, reply: &str) -> bool {
        match kind {
            Kind::WifiKey => {
                if (16..=64).contains(&reply.len())
                    && reply.bytes().all(|byte| (33..=126).contains(&byte))
                {
                    self.wifi_key = reply.to_owned();
                }
            }
            Kind::NameRead => {
                if let Some(name) = wifi::parse_name(reply) {
                    self.wifi_setup.name = name;
                    self.wifi_setup.name_loaded = true;
                } else {
                    self.wifi_setup.name_message =
                        "Atualize o firmware para nomear o controlador.".into();
                }
            }
            Kind::NameSave => {
                self.wifi_setup.name_loaded = true;
                self.wifi_setup.name_message = if reply == "OK" {
                    "Nome salvo no controlador."
                } else {
                    "Não foi possível salvar o nome."
                }
                .into();
            }
            Kind::WifiRead | Kind::WifiStatus => {
                if let Some((ssid, status)) = wifi::parse_status(reply) {
                    if matches!(kind, Kind::WifiRead) {
                        self.wifi_setup.ssid = ssid;
                    }
                    self.wifi_setup.supported = true;
                    self.wifi_setup.network_status = status;
                    self.wifi_setup.next_status = Some(Instant::now() + Duration::from_secs(1));
                } else {
                    self.wifi_setup.supported = false;
                    self.wifi_setup.next_status = None;
                    self.wifi_setup.network_status =
                        "Atualize o firmware para configurar a rede por USB.".into();
                }
            }
            Kind::WifiSave => {
                self.wifi_setup.pending = false;
                self.wifi_setup.message = match reply {
                    "OK" => {
                        self.wifi_host.clear();
                        self.wifi_setup.password.clear();
                        self.wifi_setup.network_status = "Buscando conexão…".into();
                        self.wifi_setup.next_status = Some(Instant::now());
                        "Rede salva no controlador."
                    }
                    "ERR BUSY" => "Pare os motores e tente novamente.",
                    "ERR NVS" => "O controlador não conseguiu salvar a rede.",
                    "ERR WIFI DRIVER" => "O controlador não conseguiu reiniciar o Wi-Fi.",
                    "ERR WIFI INPUT" => "Confira o nome e a senha da rede.",
                    _ => "O controlador recusou a alteração da rede.",
                }
                .into();
            }
            _ => return false,
        }
        true
    }

    fn add_sample(&mut self, sample: Sample) {
        if sample.motor != self.motor {
            return;
        }
        if matches!(self.calibration, EncoderCalibration::Measuring(_))
            && (sample.mode != 0
                || sample.pwm != 0
                || self.sample.is_some_and(|last| last.ms > sample.ms))
        {
            self.calibration = EncoderCalibration::Ready;
            self.status = "Medição do encoder interrompida. Inicie de novo.".into();
        }
        if self.history.back().is_some_and(|last| last.ms > sample.ms) {
            self.history.clear();
        }
        while self
            .history
            .front()
            .is_some_and(|first| sample.ms - first.ms > HISTORY_MS)
        {
            self.history.pop_front();
        }
        if self.history.back().is_none_or(|last| last.ms != sample.ms) {
            self.history.push_back(sample);
        }
        self.sample = Some(sample);
    }

    fn header(&mut self, ui: &mut Ui, context: &egui::Context) {
        ui.horizontal(|ui| {
            ui.heading(RichText::new("Open-RDK  /  Bancada de motores").size(23.0));
            ui.with_layout(egui::Layout::right_to_left(egui::Align::Center), |ui| {
                if ui.button("Console de comandos").clicked() {
                    self.console = !self.console;
                }
            });
        });
        ui.add_space(8.0);
        ui.horizontal_wrapped(|ui| {
            ui.add_enabled_ui(self.link.is_none(), |ui| {
                ui.selectable_value(&mut self.wifi, true, "Wi-Fi");
                ui.selectable_value(&mut self.wifi, false, "USB");
                if self.wifi {
                    ui.add(
                        egui::TextEdit::singleline(&mut self.wifi_host)
                            .desired_width(125.0)
                            .hint_text("IPv4 automático"),
                    );
                    ui.add(
                        egui::TextEdit::singleline(&mut self.wifi_key)
                            .password(true)
                            .desired_width(110.0)
                            .hint_text("Chave da placa"),
                    );
                } else {
                    egui::ComboBox::from_id_salt("usb")
                        .width(128.0)
                        .selected_text(if self.port.is_empty() {
                            "Porta USB"
                        } else {
                            &self.port
                        })
                        .show_ui(ui, |ui| {
                            for port in &self.ports {
                                ui.selectable_value(&mut self.port, port.clone(), port);
                            }
                        });
                    if ui.button("Atualizar portas").clicked() {
                        self.refresh_ports();
                    }
                }
            });
            if self.link.is_some() {
                if ui.button("Desconectar").clicked() {
                    self.close("Desconectado".into());
                }
            } else if ui
                .add_enabled(
                    if self.wifi {
                        self.wifi_key.trim().len() >= 16
                    } else {
                        !self.port.is_empty()
                    },
                    egui::Button::new("Conectar"),
                )
                .clicked()
            {
                self.history.clear();
                let endpoint = if self.wifi {
                    Endpoint::Wifi {
                        host: self.wifi_host.clone(),
                        key: self.wifi_key.trim().to_owned(),
                    }
                } else {
                    Endpoint::Usb(self.port.clone())
                };
                self.link = Some(Link::open(endpoint, context.clone()));
                self.status = if self.wifi {
                    "Conectando pela rede…"
                } else {
                    "Abrindo a porta USB…"
                }
                .into();
            }
            let color = if self.settings.is_some() {
                GREEN
            } else {
                MUTED
            };
            ui.label(RichText::new(&self.status).color(color));
        });
    }

    fn controller_ui(&mut self, ui: &mut Ui) {
        ui.heading("Controlador");
        if self.settings.is_none() {
            ui.label("Conecte o controlador por USB ou Wi-Fi.");
            return;
        }
        let wifi = &mut self.wifi_setup;
        let can_queue = self.queue.is_none() && !self.stop;
        let mut save = None;
        let mut save_name = None;
        ui.label("Nome do controlador");
        ui.horizontal(|ui| {
            ui.add_enabled(wifi.name_loaded, egui::TextEdit::singleline(&mut wifi.name));
            let command = wifi::name_command(&wifi.name);
            if ui
                .add_enabled(
                    wifi.name_loaded && can_queue && command.is_some(),
                    egui::Button::new("Salvar nome"),
                )
                .clicked()
            {
                save_name = command;
            }
        });
        if !wifi.name_message.is_empty() {
            ui.label(&wifi.name_message);
        }
        ui.separator();
        ui.heading("Wi-Fi");
        if self.wifi {
            ui.label("Conecte pelo cabo USB para trocar a rede.");
        } else {
            ui.label(&wifi.network_status);
            ui.add_space(6.0);
            ui.add_enabled_ui(wifi.supported && !wifi.pending, |ui| {
                ui.label("Rede de 2,4 GHz");
                ui.add(egui::TextEdit::singleline(&mut wifi.ssid).desired_width(350.0));
                ui.label("Senha WPA2 (8 a 63 bytes)");
                ui.add(
                    egui::TextEdit::singleline(&mut wifi.password)
                        .password(true)
                        .desired_width(350.0),
                );
            });
            if !wifi.message.is_empty() {
                ui.label(&wifi.message);
            }
            ui.horizontal(|ui| {
                let command = wifi::save_command(&wifi.ssid, &wifi.password);
                if ui
                    .add_enabled(
                        wifi.supported && !wifi.pending && can_queue && command.is_some(),
                        egui::Button::new("Salvar e conectar"),
                    )
                    .clicked()
                {
                    save = command;
                }
            });
            if !self.wifi_key.is_empty() && ui.link("Copiar chave de controle").clicked() {
                ui.ctx().copy_text(self.wifi_key.clone());
            }
        }
        if let Some(command) = save_name {
            wifi.name_loaded = false;
            wifi.name_message = "Salvando o nome…".into();
            self.send_later(Kind::NameSave, command);
        } else if let Some(command) = save {
            wifi.pending = true;
            wifi.message = "Salvando a rede…".into();
            self.send_later(Kind::WifiSave, command);
        }
    }

    fn settings_ui(&mut self, ui: &mut Ui) {
        ui.heading("Configuração dos motores");
        ui.add_space(5.0);
        let Some(mut value) = self.settings else {
            ui.label("Conecte a placa para ler a configuração.");
            return;
        };
        let idle = self
            .sample
            .is_some_and(|sample| sample.mode == 0 && sample.pwm == 0)
            && !matches!(self.calibration, EncoderCalibration::Measuring(_));
        let mut request = None;
        ui.add_enabled_ui(idle, |ui| {
            if value.individual_polarity {
                ui.strong("Inversão por motor");
                egui::Grid::new("motor-polarity").num_columns(if value.dead_zone.is_some() { 4 } else { 3 }).show(ui, |ui| {
                    ui.label("Motor");
                    ui.label("Direção");
                    ui.label("Encoder");
                    if value.dead_zone.is_some() { ui.label("Zona morta"); }
                    ui.end_row();
                    for motor in 0..4 {
                        let bit = 1 << motor;
                        ui.label(format!("M{}", motor + 1));
                        polarity_checkbox(ui, &mut value.motor_invert, bit);
                        polarity_checkbox(ui, &mut value.encoder_invert, bit);
                        if let Some(dead_zone) = &mut value.dead_zone {
                            ui.add(egui::DragValue::new(&mut dead_zone[motor]).range(0..=100).suffix(" %"))
                                .on_hover_text("PWM mínimo em posição, PWM direto e deslocamento. O PID de velocidade ignora este ajuste.");
                        }
                        ui.end_row();
                    }
                });
            } else {
                let mut inverted = value.encoder_invert == ALL_MOTORS;
                if ui.checkbox(&mut inverted, "Inverter todos os encoders").changed() {
                    value.encoder_invert = if inverted { ALL_MOTORS } else { 0 };
                }
                ui.label("Atualize o firmware para configurar a inversão por motor.");
            }
            ui.separator();
            ui.strong("Parâmetros compartilhados");
            egui::Grid::new("encoder-config").num_columns(2).spacing([12.0, 8.0]).show(ui, |ui| {
                ui.label("Contagens / volta (×4)")
                    .on_hover_text("Contagens de quadratura por volta do eixo de saída. Zero desabilita o PID.");
                ui.add(egui::DragValue::new(&mut value.counts).range(0..=MAX_COUNTS_PER_REV));
                ui.end_row();
                ui.label("Filtro de velocidade");
                ui.add(egui::DragValue::new(&mut value.cutoff).range(0.1..=30.0).speed(0.1).suffix(" Hz"));
                ui.end_row();
                ui.label("Limite de PWM do PID");
                ui.add(egui::DragValue::new(&mut value.limit).range(1..=100).suffix(" %"));
                ui.end_row();
            });
            ui.separator();
            gains_ui(ui, "PID de velocidade", &mut value.speed);
            ui.separator();
            gains_ui(ui, "PID de posição", &mut value.position);
            if let Some(window) = &mut value.position_integral_window {
                ui.horizontal_wrapped(|ui| {
                    ui.label("Limite de erro da integral");
                    ui.add(egui::DragValue::new(window).range(0.0..=36_000.0).speed(0.1).max_decimals(2).suffix(" °"));
                });
                ui.label("0° mantém a integral sem limite de erro.");
            }
            ui.separator();
            let dirty = self.applied != Some(value);
            ui.horizontal_wrapped(|ui| {
                if ui.add_enabled(dirty, egui::Button::new("Aplicar")).clicked() {
                    request = Some((Kind::Apply(value), value.to_string()));
                }
                if ui.add_enabled(!dirty, egui::Button::new("Gravar na placa")).clicked() {
                    request = Some((Kind::Save, "TUNE SAVE".into()));
                }
                if ui.button("Ler").clicked() {
                    request = Some((Kind::ReadConfig, value.read_command().into()));
                }
            });
        });
        if !idle {
            ui.label(RichText::new("Pare o ensaio para editar a configuração.").color(MUTED));
        }
        self.settings = Some(value);
        if let Some((kind, command)) = request {
            self.send_later(kind, command);
        }
    }

    fn test_ui(&mut self, ui: &mut Ui) {
        ui.heading("Ensaio do motor");
        ui.add_space(4.0);
        let old_selection = (self.motor, self.mode);
        ui.horizontal_wrapped(|ui| {
            for motor in 1..=4 {
                ui.selectable_value(&mut self.motor, motor, format!("M{motor}"));
            }
            ui.separator();
            ui.selectable_value(&mut self.mode, Mode::Speed, "Velocidade");
            ui.selectable_value(&mut self.mode, Mode::Position, "Posição");
            ui.selectable_value(&mut self.mode, Mode::Pwm, "PWM direto");
        });
        if (self.motor, self.mode) != old_selection {
            self.stop_now();
            self.history.clear();
            self.sample = None;
            self.calibration = EncoderCalibration::Ready;
            self.target = 0.0;
        }

        let live = self.settings.is_some();
        let direct = self.mode == Mode::Pwm;
        let configured = direct || self.applied.is_some_and(|config| config.counts > 0);
        let pending_changes = self.settings != self.applied;
        let pending_polarity = self
            .settings
            .zip(self.applied)
            .is_some_and(|(draft, applied)| {
                draft.encoder_invert != applied.encoder_invert
                    || draft.motor_invert != applied.motor_invert
                    || draft.dead_zone != applied.dead_zone
            });
        let idle = self.sample.is_some_and(|s| s.mode == 0 && s.pwm == 0);
        ui.horizontal_wrapped(|ui| {
            ui.label(if direct { "PWM direto" } else { "Referência" });
            let limit = self.mode.limit();
            if direct {
                ui.add(
                    egui::Slider::new(&mut self.target, -100.0..=100.0)
                        .integer()
                        .suffix(" %"),
                );
            } else {
                ui.add(
                    egui::DragValue::new(&mut self.target)
                        .speed(0.5)
                        .range(-limit..=limit)
                        .suffix(format!(" {}", self.mode.unit())),
                );
            }
            let run = ui.add_enabled(
                live && configured
                    && (direct || !pending_changes)
                    && !pending_polarity
                    && !self.stop
                    && !matches!(self.calibration, EncoderCalibration::Measuring(_)),
                egui::Button::new(if direct {
                    "Aplicar PWM"
                } else {
                    "Enviar referência"
                })
                .fill(Color32::from_rgb(30, 87, 73)),
            );
            if run.clicked() {
                if direct {
                    let power = self.target.round() as i32;
                    let mut outputs = [0; 4];
                    outputs[(self.motor - 1) as usize] = power;
                    let [a, b, c, d] = outputs;
                    self.send_later(
                        Kind::RunPwm(power != 0),
                        format!("SET MOTORS {a} {b} {c} {d}"),
                    );
                } else {
                    let cmd = format!(
                        "TUNE RUN {} {} {:.4}",
                        self.motor, self.mode as i32, self.target
                    );
                    self.send_later(Kind::Run, cmd);
                }
            }
            if ui
                .add_enabled(
                    live,
                    egui::Button::new(RichText::new("Parar  Esc").color(RED)),
                )
                .clicked()
            {
                self.stop_now();
            }
            if ui
                .add_enabled(live && idle, egui::Button::new("Zerar posição"))
                .clicked()
            {
                self.send_later(Kind::Zero, format!("TUNE ZERO {}", self.motor));
            }
            if ui
                .add_enabled(live, egui::Button::new("Medir pulsos por volta"))
                .clicked()
            {
                self.calibration_open = true;
            }
        });
        if direct {
            ui.label(
                RichText::new("Malha aberta. O sinal indica o sentido de rotação.").color(MUTED),
            );
        }
        if live && !configured {
            ui.label(
                RichText::new("Informe as contagens por volta para habilitar o PID.").color(GOLD),
            );
        }
        if pending_polarity {
            ui.label(RichText::new("Aplique os ajustes antes de rodar o motor.").color(GOLD));
        }

        ui.add_space(9.0);
        ui.horizontal_wrapped(|ui| {
            let unit = self.mode.unit();
            let reference = self
                .sample
                .filter(|s| !direct && s.mode == self.mode as i32)
                .map(|s| format!("{:.2} {unit}", s.target));
            metric(ui, "Referência", reference, GOLD);
            metric(
                ui,
                "Bateria",
                self.sample
                    .and_then(|s| s.battery_mv)
                    .map(|mv| format!("{:.2} V", f64::from(mv) / 1000.0)),
                Color32::WHITE,
            );
            metric(
                ui,
                "Medição",
                self.sample
                    .map(|s| format!("{:.2} {unit}", s.value(self.mode))),
                GREEN,
            );
            metric(
                ui,
                "PWM aplicado",
                self.sample.map(|s| format!("{} %", s.pwm)),
                Color32::WHITE,
            );
            metric(
                ui,
                "Encoder",
                self.sample.map(|s| format!("{}", s.count)),
                Color32::WHITE,
            );
        });
        ui.add_space(10.0);
        self.plot(ui);
    }

    fn calibration_window(&mut self, context: &egui::Context) {
        let mut open = self.calibration_open;
        if !open {
            return;
        }
        egui::Window::new("Pulsos por volta do encoder")
            .open(&mut open)
            .default_width(350.0)
            .show(context, |ui| {
                ui.strong(format!("Motor M{}", self.motor));
                ui.label("Pare o ensaio e marque a roda ou o eixo de saída. Mantenha a placa e o encoder ligados.");
                let stationary = self
                    .sample
                    .filter(|sample| sample.mode == 0 && sample.pwm == 0)
                    .filter(|_| !self.stop && self.queue.is_none());
                match self.calibration {
                    EncoderCalibration::Ready => {
                        ui.horizontal(|ui| {
                            ui.label("Voltas completas");
                            ui.add(egui::DragValue::new(&mut self.calibration_turns).range(1..=u32::MAX));
                        });
                        if let Some(sample) = stationary {
                            if ui.button("Iniciar medição").clicked() {
                                self.calibration = EncoderCalibration::Measuring(sample);
                            }
                        } else {
                            ui.label("Use Parar e aguarde a leitura do encoder.");
                        }
                    }
                    EncoderCalibration::Measuring(start) => {
                        ui.label(format!(
                            "Voltas completas a medir: {}. Gire à mão no mesmo sentido e pare na marca.",
                            self.calibration_turns
                        ));
                        if let Some(sample) = stationary {
                            let delta = sample.count.abs_diff(start.count);
                            ui.label(format!("{delta} contagens desde o início"));
                            if ui
                                .add_enabled(delta > 0, egui::Button::new("Concluir medição"))
                                .clicked()
                            {
                                self.calibration = EncoderCalibration::Measured(delta);
                            }
                        }
                        if ui.button("Cancelar medição").clicked() {
                            self.calibration = EncoderCalibration::Ready;
                        }
                    }
                    EncoderCalibration::Measured(delta) => {
                        let counts = delta as f64 / f64::from(self.calibration_turns);
                        ui.strong(format!("{counts:.2} contagens ×4 por volta"));
                        ui.label(format!("{:.2} pulsos por volta em um canal", counts / 4.0));
                        let rounded = counts.round();
                        if (1.0..=f64::from(MAX_COUNTS_PER_REV)).contains(&rounded) {
                            let selected = rounded as i32;
                            if ui
                                .add_enabled(
                                    stationary.is_some(),
                                    egui::Button::new(format!("Usar {selected} na configuração")),
                                )
                                .clicked()
                            {
                                if let Some(settings) = &mut self.settings {
                                    settings.counts = selected;
                                    self.status = "Contagens preenchidas. Clique em Aplicar para atualizar M1–M4.".into();
                                    self.calibration_open = false;
                                }
                            }
                        } else {
                            ui.label("O resultado está fora da faixa aceita pela configuração.");
                        }
                        if ui.button("Medir novamente").clicked() {
                            self.calibration = EncoderCalibration::Ready;
                        }
                    }
                }
            });
        if !open || !self.calibration_open {
            self.calibration_open = false;
            self.calibration = EncoderCalibration::Ready;
        }
    }

    fn plot(&self, ui: &mut Ui) {
        let base = self.history.front().map_or(0, |s| s.ms);
        let x = |s: &Sample| (s.ms - base) as f64 / 1000.0;
        let measured: Vec<_> = self
            .history
            .iter()
            .map(|s| [x(s), s.value(self.mode)])
            .collect();
        let mut segments = Vec::new();
        let mut segment = Vec::new();
        for sample in &self.history {
            if self.mode != Mode::Pwm && sample.mode == self.mode as i32 {
                segment.push([x(sample), sample.target]);
            } else if !segment.is_empty() {
                segments.push(std::mem::take(&mut segment));
            }
        }
        if !segment.is_empty() {
            segments.push(segment);
        }
        Plot::new(("telemetry", self.motor, self.mode as i32))
            .legend(Legend::default())
            .x_axis_label("Tempo (s)")
            .y_axis_label(self.mode.unit())
            .height(ui.available_height().max(255.0))
            .show(ui, |plot| {
                plot.line(
                    Line::new(measured)
                        .name(if self.mode == Mode::Pwm {
                            "PWM aplicado"
                        } else {
                            "Medição"
                        })
                        .color(GREEN)
                        .width(2.0_f32),
                );
                for reference in segments {
                    if reference.len() == 1 {
                        plot.points(
                            egui_plot::Points::new(reference)
                                .name("Referência")
                                .color(GOLD),
                        );
                    } else {
                        plot.line(
                            Line::new(reference)
                                .name("Referência")
                                .color(GOLD)
                                .width(2.0_f32),
                        );
                    }
                }
            });
    }

    fn console_window(&mut self, context: &egui::Context) {
        let mut open = self.console;
        egui::Window::new("Console de comandos")
            .open(&mut open)
            .default_width(600.0)
            .show(context, |ui| {
                egui::ScrollArea::vertical()
                    .max_height(290.0)
                    .stick_to_bottom(true)
                    .show(ui, |ui| {
                        for entry in &self.log {
                            ui.monospace(entry);
                        }
                    });
                ui.separator();
                ui.horizontal(|ui| {
                    let text = ui.add(
                        egui::TextEdit::singleline(&mut self.command)
                            .hint_text("GET INFO")
                            .desired_width(430.0)
                            .font(egui::TextStyle::Monospace),
                    );
                    let cmd = self.command.trim();
                    let enabled = self.settings.is_some() && wire::frame(cmd, 0).is_some();
                    let clicked = ui
                        .add_enabled(enabled, egui::Button::new("Enviar"))
                        .clicked();
                    if enabled
                        && (clicked
                            || (text.lost_focus() && ui.input(|i| i.key_pressed(egui::Key::Enter))))
                    {
                        self.send_later(Kind::Console, cmd.to_owned());
                        text.request_focus();
                    }
                });
            });
        self.console = open;
    }
}

fn metric(ui: &mut Ui, title: &str, value: Option<String>, color: Color32) {
    egui::Frame::new()
        .fill(Color32::from_rgb(25, 39, 48))
        .corner_radius(8)
        .inner_margin(egui::Margin::symmetric(12, 7))
        .show(ui, |ui| {
            ui.set_min_width(105.0);
            ui.vertical(|ui| {
                ui.label(RichText::new(title).color(MUTED));
                ui.label(
                    RichText::new(value.as_deref().unwrap_or("—"))
                        .size(20.0)
                        .color(color),
                );
            });
        });
}

fn polarity_checkbox(ui: &mut Ui, mask: &mut u8, bit: u8) {
    let mut inverted = *mask & bit != 0;
    if ui.checkbox(&mut inverted, "Inverter").changed() {
        *mask ^= bit;
    }
}

fn gains_ui(ui: &mut Ui, title: &str, gains: &mut Gains) {
    ui.strong(title);
    egui::Grid::new(title)
        .num_columns(2)
        .spacing([12.0, 6.0])
        .show(ui, |ui| {
            for (name, gain) in [
                ("Kp", &mut gains.kp),
                ("Ki", &mut gains.ki),
                ("Kd", &mut gains.kd),
            ] {
                ui.label(name);
                ui.add(
                    egui::DragValue::new(gain)
                        .range(0.0..=10_000.0)
                        .speed(0.01)
                        .max_decimals(6),
                );
                ui.end_row();
            }
        });
}

impl eframe::App for Bench {
    fn update(&mut self, context: &egui::Context, _: &mut eframe::Frame) {
        if context.input(|i| i.key_pressed(egui::Key::Escape)) {
            self.stop_now();
        }
        egui::TopBottomPanel::top("connection").show(context, |ui| {
            self.header(ui, context);
            ui.horizontal(|ui| {
                ui.selectable_value(&mut self.wifi_setup.open, false, "Motores");
                ui.selectable_value(&mut self.wifi_setup.open, true, "Controlador");
            });
        });
        if self.wifi_setup.open {
            egui::CentralPanel::default().show(context, |ui| self.controller_ui(ui));
            self.console_window(context);
            self.process_link();
            if self.link.is_some() {
                context.request_repaint_after(Duration::from_millis(20));
            }
            return;
        }
        egui::SidePanel::left("shared-settings")
            .default_width(290.0)
            .min_width(275.0)
            .show(context, |ui| {
                egui::ScrollArea::vertical().show(ui, |ui| self.settings_ui(ui));
            });
        egui::CentralPanel::default().show(context, |ui| self.test_ui(ui));
        self.calibration_window(context);
        self.console_window(context);
        self.process_link();
        if self.link.is_some() {
            context.request_repaint_after(Duration::from_millis(20));
        }
    }
}

fn main() -> eframe::Result<()> {
    let options = eframe::NativeOptions {
        viewport: egui::ViewportBuilder::default()
            .with_inner_size([1080.0, 695.0])
            .with_min_inner_size([790.0, 530.0]),
        ..Default::default()
    };
    eframe::run_native(
        "Open-RDK Lite — Bancada de motores",
        options,
        Box::new(|cc| {
            let mut style = (*cc.egui_ctx.style()).clone();
            style.visuals = egui::Visuals::dark();
            style.visuals.panel_fill = Color32::from_rgb(16, 27, 35);
            style.visuals.extreme_bg_color = Color32::from_rgb(12, 21, 29);
            style.visuals.selection.bg_fill = Color32::from_rgb(31, 86, 74);
            style.spacing.item_spacing = egui::vec2(9.0, 8.0);
            style.spacing.button_padding = egui::vec2(10.0, 6.0);
            cc.egui_ctx.set_style(style);
            Ok(Box::new(Bench::new()))
        }),
    )
}

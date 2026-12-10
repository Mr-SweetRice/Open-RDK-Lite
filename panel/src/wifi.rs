use std::{net::Ipv4Addr, time::Instant};

pub const READ: &str = "WIFI GET CONFIG";

#[derive(Default)]
pub struct Setup {
    pub open: bool,
    pub ssid: String,
    pub password: String,
    pub network_status: String,
    pub message: String,
    pub supported: bool,
    pub pending: bool,
    pub next_status: Option<Instant>,
    pub name: String,
    pub name_loaded: bool,
    pub name_message: String,
}

pub fn save_command(ssid: &str, password: &str) -> Option<String> {
    if !(1..=32).contains(&ssid.len())
        || !(8..=63).contains(&password.len())
        || ssid.contains('\0')
        || password.contains('\0')
    {
        return None;
    }
    Some(format!("WIFI SET {} {}", hex(ssid), hex(password)))
}

fn hex(text: &str) -> String {
    use std::fmt::Write;
    let mut encoded = String::with_capacity(text.len() * 2);
    for byte in text.bytes() {
        let _ = write!(encoded, "{byte:02x}");
    }
    encoded
}

pub fn name_command(name: &str) -> Option<String> {
    let name = name.trim();
    if name.is_empty() || name.len() > 48 || name.chars().any(char::is_control) {
        return None;
    }
    Some(format!("CONTROLLER NAME SET {}", hex(name)))
}

pub fn parse_name(reply: &str) -> Option<String> {
    String::from_utf8(decode_hex(reply.strip_prefix("NAME,")?, 96)?).ok()
}

fn decode_hex(encoded: &str, limit: usize) -> Option<Vec<u8>> {
    if encoded.len() > limit || !encoded.is_ascii() || encoded.len() % 2 != 0 {
        return None;
    }
    (0..encoded.len())
        .step_by(2)
        .map(|i| u8::from_str_radix(&encoded[i..i + 2], 16).ok())
        .collect()
}

pub fn parse_status(reply: &str) -> Option<(String, String)> {
    let mut parts = reply.split(',');
    if parts.next()? != "WC1" {
        return None;
    }
    let encoded = parts.next()?;
    let ssid = decode_hex(encoded, 64)?;
    let ip = parts.next()?;
    let reason = parts.next()?.parse::<u16>().ok()?;
    if parts.next().is_some() {
        return None;
    }
    let status = if ip != "-" {
        format!("Conectado · IP {}", ip.parse::<Ipv4Addr>().ok()?)
    } else if ssid.is_empty() {
        "Nenhuma rede configurada".into()
    } else {
        match reason {
            0 => "Buscando conexão…".into(),
            201 => "Rede não encontrada · confira o nome e a faixa de 2,4 GHz".into(),
            15 | 202 | 204 => "Falha de autenticação · confira a senha".into(),
            _ => format!("Wi-Fi desconectado · código {reason}"),
        }
    };
    Some((String::from_utf8_lossy(&ssid).into_owned(), status))
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn usb_frame_fits_the_largest_network_and_password() {
        let command = save_command(&"á".repeat(16), &"p".repeat(63)).unwrap();
        assert_eq!(command.len(), 200);
        assert!(crate::wire::frame(&command, 1).is_some());
        assert!(save_command(&"á".repeat(17), "password").is_none());
        assert!(save_command("Rede", "1234567").is_none());
    }

    #[test]
    fn reads_network_name_and_ip_from_the_board() {
        assert_eq!(
            parse_status("WC1,526564652041,192.168.1.9,0"),
            Some(("Rede A".into(), "Conectado · IP 192.168.1.9".into()))
        );
        assert!(parse_status("WC1,ZZ,-,201").is_none());
        assert!(parse_status("WC1,52,-,201,password").is_none());
    }

    #[test]
    fn controller_name_round_trips_accented_text() {
        let cmd = name_command("  Robô A  ").unwrap();
        let encoded = cmd.strip_prefix("CONTROLLER NAME SET ").unwrap();
        assert_eq!(
            parse_name(&format!("NAME,{encoded}")).as_deref(),
            Some("Robô A")
        );
        assert!(name_command(" ").is_none());
        assert!(name_command(&"á".repeat(25)).is_none());
        assert!(name_command("Robô\nA").is_none());
    }
}

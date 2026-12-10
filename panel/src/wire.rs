use std::fmt;

const SYNC: [u8; 4] = [0xaa, 0x55, 0xaa, 0x55];
const MAX_TEXT: usize = 200;
pub const BAUD: u32 = 512_000;
pub const MAX_COUNTS_PER_REV: i32 = 1_000_000;
pub const ALL_MOTORS: u8 = 0b1111;

pub fn frame(command: &str, sequence: u32) -> Option<Vec<u8>> {
    if command.is_empty()
        || command.len() > MAX_TEXT
        || !command.bytes().all(|b| (32..=126).contains(&b))
    {
        return None;
    }
    let mut bytes = SYNC.to_vec();
    bytes.push(command.len() as u8);
    bytes.extend_from_slice(command.as_bytes());
    bytes.push(1); // Open-RDK CMD.
    bytes.extend_from_slice(&sequence.to_be_bytes()[1..]);
    Some(bytes)
}

#[derive(Default)]
pub struct Decoder(Vec<u8>);

impl Decoder {
    pub fn feed(&mut self, bytes: &[u8], sequence: u32) -> Option<String> {
        self.0.extend_from_slice(bytes);
        loop {
            let Some(start) = self.0.windows(4).position(|window| window == SYNC) else {
                let keep = (1..=3)
                    .rev()
                    .find(|&n| self.0.ends_with(&SYNC[..n]))
                    .unwrap_or(0);
                self.0.drain(..self.0.len() - keep);
                return None;
            };
            self.0.drain(..start);
            let len = *self.0.get(4)? as usize;
            if !(1..=MAX_TEXT).contains(&len) {
                self.0.remove(0);
                continue;
            }
            let size = len + 9;
            if self.0.len() < size {
                return None;
            }
            let seq = &self.0[size - 3..size];
            let matches = self.0[size - 4] == 1 && seq == &sequence.to_be_bytes()[1..];
            let payload = matches
                .then(|| String::from_utf8(self.0[5..5 + len].to_vec()).ok())
                .flatten();
            self.0.drain(..size);
            if payload.is_some() {
                return payload;
            }
        }
    }
}

#[derive(Clone, Copy, Debug, Default, PartialEq)]
pub struct Gains {
    pub kp: f64,
    pub ki: f64,
    pub kd: f64,
}

#[derive(Clone, Copy, Debug, PartialEq)]
pub struct Config {
    pub counts: i32,
    pub cutoff: f64,
    pub limit: i32,
    pub encoder_invert: u8,
    pub motor_invert: u8,
    pub individual_polarity: bool,
    pub dead_zone: Option<[u8; 4]>,
    pub position_integral_window: Option<f64>,
    pub speed: Gains,
    pub position: Gains,
}

impl Config {
    pub fn parse(s: &str) -> Option<Self> {
        let f: Vec<_> = s.split(',').collect();
        let individual_polarity = match (f.first().copied(), f.len()) {
            (Some("CFG1"), 11) => false,
            (Some("CFG2"), 12) => true,
            (Some("CFG3"), 16) => true,
            (Some("CFG4"), 17) => true,
            _ => return None,
        };
        let gains = if individual_polarity { 6 } else { 5 };
        let read_gain = |i: usize| {
            Some(Gains {
                kp: bounded(f[i], 0.0, 10000.0)?,
                ki: bounded(f[i + 1], 0.0, 10000.0)?,
                kd: bounded(f[i + 2], 0.0, 10000.0)?,
            })
        };
        Some(Self {
            counts: int(f[1], 0, MAX_COUNTS_PER_REV)?,
            cutoff: bounded(f[2], 0.1, 30.0)?,
            limit: int(f[3], 1, 100)?,
            encoder_invert: if individual_polarity {
                int(f[4], 0, i32::from(ALL_MOTORS))? as u8
            } else {
                match f[4] {
                    "1" => 0,
                    "-1" => ALL_MOTORS,
                    _ => return None,
                }
            },
            motor_invert: if individual_polarity {
                int(f[5], 0, i32::from(ALL_MOTORS))? as u8
            } else {
                0
            },
            individual_polarity,
            dead_zone: if f.len() >= 16 {
                let mut values = [0; 4];
                for (value, field) in values.iter_mut().zip(&f[12..]) {
                    *value = int(field, 0, 100)? as u8;
                }
                Some(values)
            } else {
                None
            },
            position_integral_window: if f[0] == "CFG4" {
                Some(bounded(f[16], 0.0, 36_000.0)?)
            } else {
                None
            },
            speed: read_gain(gains)?,
            position: read_gain(gains + 3)?,
        })
    }

    pub fn read_command(self) -> &'static str {
        if self.position_integral_window.is_some() {
            "TUNE GETCFG4"
        } else if self.dead_zone.is_some() {
            "TUNE GETCFG3"
        } else if self.individual_polarity {
            "TUNE GETCFG2"
        } else {
            "TUNE GETCFG"
        }
    }
}

impl fmt::Display for Config {
    fn fmt(&self, f: &mut fmt::Formatter<'_>) -> fmt::Result {
        let Self {
            counts,
            cutoff,
            limit,
            encoder_invert,
            motor_invert,
            individual_polarity,
            dead_zone,
            position_integral_window,
            speed,
            position,
        } = self;
        if *individual_polarity {
            let version = if position_integral_window.is_some() {
                4
            } else if dead_zone.is_some() {
                3
            } else {
                2
            };
            write!(
                f,
                "TUNE CFG{version} {counts} {cutoff:.6} {limit} {encoder_invert} {motor_invert}"
            )?;
        } else {
            let sign = if *encoder_invert == ALL_MOTORS { -1 } else { 1 };
            write!(f, "TUNE CFG {counts} {cutoff:.6} {limit} {sign}")?;
        }
        write!(
            f,
            " {:.6} {:.6} {:.6} {:.6} {:.6} {:.6}",
            speed.kp, speed.ki, speed.kd, position.kp, position.ki, position.kd
        )?;
        if let Some([m1, m2, m3, m4]) = dead_zone {
            write!(f, " {m1} {m2} {m3} {m4}")?;
        }
        if let Some(window) = position_integral_window {
            write!(f, " {window:.6}")?;
        }
        Ok(())
    }
}

fn bounded(field: &str, min: f64, max: f64) -> Option<f64> {
    let v = field.parse().ok()?;
    (min..=max).contains(&v).then_some(v)
}

fn int(field: &str, min: i32, max: i32) -> Option<i32> {
    let v = field.parse().ok()?;
    (min..=max).contains(&v).then_some(v)
}

#[derive(Clone, Copy, Debug, Eq, PartialEq)]
pub enum Mode {
    Speed = 1,
    Position = 2,
    Pwm = 3,
}

impl Mode {
    pub fn unit(self) -> &'static str {
        match self {
            Self::Speed => "rpm",
            Self::Position => "°",
            Self::Pwm => "%",
        }
    }

    pub fn limit(self) -> f64 {
        match self {
            Self::Speed => 3000.0,
            Self::Position => 36_000.0,
            Self::Pwm => 100.0,
        }
    }
}

#[derive(Clone, Copy, Debug)]
pub struct Sample {
    pub motor: i32,
    pub ms: u64,
    pub mode: i32,
    pub target: f64,
    pub rpm: f64,
    pub degrees: f64,
    pub pwm: i32,
    pub count: i64,
    pub battery_mv: Option<i32>,
}

impl Sample {
    pub fn parse(s: &str) -> Option<Self> {
        let f: Vec<_> = s.split(',').collect();
        if !(9..=10).contains(&f.len()) || f[0] != "S1" {
            return None;
        }
        Some(Self {
            motor: int(f[1], 1, 4)?,
            ms: f[2].parse().ok()?,
            mode: int(f[3], 0, 3)?,
            target: bounded(f[4], -36_000.0, 36_000.0)?,
            rpm: bounded(f[5], -f64::MAX, f64::MAX)?,
            degrees: bounded(f[6], -f64::MAX, f64::MAX)?,
            pwm: int(f[7], -100, 100)?,
            count: f[8].parse().ok()?,
            battery_mv: f.get(9).and_then(|mv| int(mv, 0, 50_000)),
        })
    }

    pub fn value(self, mode: Mode) -> f64 {
        match mode {
            Mode::Speed => self.rpm,
            Mode::Position => self.degrees,
            Mode::Pwm => f64::from(self.pwm),
        }
    }
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn decoder_matches_sequence_after_noise_and_fragmentation() {
        let mut decoder = Decoder::default();
        let mut input = vec![0xf0, 0xaa, 0x55, 0xaa, 0x55, 0xff];
        input.extend(frame("OLD", 8).unwrap());
        let reply = frame("OK", 0x112233).unwrap();
        input.extend(&reply[..3]);
        assert_eq!(decoder.feed(&input, 0x112233), None);
        assert_eq!(decoder.feed(&reply[3..], 0x112233).as_deref(), Some("OK"));
    }

    #[test]
    fn typed_values_reject_nonfinite_and_out_of_range() {
        assert_eq!(
            Config::parse("CFG1,1980,8,35,-1,1,0,0,2,0,0")
                .unwrap()
                .encoder_invert,
            ALL_MOTORS
        );
        assert!(Config::parse("CFG1,1980,NaN,35,-1,1,0,0,2,0,0").is_none());
        assert!(Sample::parse("S1,4,123,2,-180,-14.5,-90,-30,-495").is_some());
        assert!(Sample::parse("S1,5,123,2,-180,-14.5,-90,-30,-495").is_none());
        assert_eq!(
            Sample::parse("S1,1,123,0,0,0,0,0,0,12450")
                .unwrap()
                .battery_mv,
            Some(12450)
        );
        assert_eq!(
            Sample::parse("S1,1,123,0,0,0,0,0,0,-1").unwrap().battery_mv,
            None
        );
        assert!(frame("SET\nOUT", 0).is_none());
    }

    #[test]
    fn individual_polarities_survive_read_and_apply() {
        let cfg = Config::parse("CFG2,140,8,35,5,10,1,0,0,2,0,0").unwrap();
        assert_eq!(cfg.read_command(), "TUNE GETCFG2");
        assert_eq!(cfg.encoder_invert, 0b0101);
        assert_eq!(cfg.motor_invert, 0b1010);
        assert_eq!(
            cfg.to_string(),
            "TUNE CFG2 140 8.000000 35 5 10 1.000000 0.000000 0.000000 2.000000 0.000000 0.000000"
        );
        assert!(Config::parse("CFG2,140,8,35,5,16,1,0,0,2,0,0").is_none());
    }
}

use std::backtrace::Backtrace;
use std::fs::OpenOptions;
use std::io::Write;
use std::sync::atomic::{AtomicUsize, Ordering};
use std::sync::Mutex;

static COUNT: AtomicUsize = AtomicUsize::new(0);
static SYMBOLS: Mutex<()> = Mutex::new(());

pub trait Scalar {
    fn kontur_value(self) -> Option<String>;
}

impl<T: ?Sized> Scalar for &&T {
    fn kontur_value(self) -> Option<String> {
        None
    }
}

macro_rules! scalars {
    ($($kind:ty),*) => {$(
        impl Scalar for &$kind {
            fn kontur_value(self) -> Option<String> {
                Some(self.to_string())
            }
        }
    )*};
}

scalars!(bool, i8, i16, i32, i64, i128, isize, u8, u16, u32, u64, u128, usize, f32, f64);

macro_rules! kontur_step {
    ($file:expr, $line:expr, $name:expr, $entry:expr $(, $value:ident)*) => {{
        #[allow(unused_imports)]
        use $crate::kontur_trace::Scalar as _;
        let fields = [
            $((stringify!($value), (&$value).kontur_value())),*
        ];
        static FIRST: std::sync::atomic::AtomicBool = std::sync::atomic::AtomicBool::new(true);
        let capture = $entry && FIRST.swap(false, std::sync::atomic::Ordering::Relaxed);
        $crate::kontur_trace::record($file, $line, $name, &fields, capture);
    }};
}
pub(crate) use kontur_step;

pub fn record(file: &str, line: u32, name: &str, fields: &[(&str, Option<String>)], capture: bool) {
    if COUNT.fetch_add(1, Ordering::Relaxed) > 1200 {
        return;
    }
    let Ok(path) = std::env::var("KONTUR_EVENTS") else { return };
    let Ok(mut log) = OpenOptions::new().append(true).create(true).open(path) else { return };
    let thread = std::thread::current().id();
    let trace = if capture {
        if let Ok(_guard) = SYMBOLS.try_lock() {
            Backtrace::force_capture().to_string()
        } else {
            String::new()
        }
    } else {
        String::new()
    };
    let mut locations = trace.lines().filter_map(|row| row.trim().strip_prefix("at "));
    let sources = locations.by_ref();
    sources.find(|row| row.contains("kontur_observer.rs:"));
    let caller = sources.nth(1).unwrap_or("");
    let values = fields.iter()
        .filter_map(|(key, value)| value.as_ref().map(|value| format!("{key}={value}")))
        .collect::<Vec<_>>()
        .join(",");
    let row = format!("{file}\t{line}\t{name}\t{thread:?}\t{caller}\t{values}\n");
    let _ = log.write_all(row.as_bytes());
}

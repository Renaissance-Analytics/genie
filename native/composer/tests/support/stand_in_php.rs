//! Says what it was given, one argument a line, and where it ran; ends with EXIT_WITH.
fn main() {
    println!("me={}", std::env::current_exe().unwrap().display());
    println!("cwd={}", std::env::current_dir().unwrap().display());
    for a in std::env::args().skip(1) {
        println!("arg={a}");
    }
    let mut line = String::new();
    std::io::stdin().read_line(&mut line).unwrap();
    println!("in={}", line.trim_end());
    std::process::exit(std::env::var("EXIT_WITH").ok().and_then(|c| c.parse().ok()).unwrap_or(0));
}

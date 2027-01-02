//! THE SETUP WINDOW'S PAGE (Tynn #1058 L3, the owner's direction C, "Wish Orb"): what the launcher hands its webview is the
//! bundled page with the mockup's own CSS put in, the three install screens, and nothing fetched. How it looks is the
//! launcher-install row's screenshots, compared with sandbox/launcher-design/shots/direction-c-{choose,install,ready}.png.
#![cfg(feature = "ui")]

use genie_launcher::ui::setup_html;

#[test]
fn the_page_is_the_mockups_install_screens_with_its_css_bundled() {
    let html = setup_html();
    assert!(!html.contains("/*GENIE_CSS*/"), "the CSS is put in place of its marker");
    assert!(html.contains("C: Wish Orb"), "direction C's theme is in the page");
    assert!(html.contains("@media (prefers-reduced-motion: reduce)"), "reduce motion is honoured");
    for id in ["s-choose", "s-install", "s-ready"] {
        assert!(html.contains(&format!("id=\"{id}\"")), "the {id} screen");
    }
}

/// "Genie only" does not do its work yet, so no window offers it, and nothing speaks of a choice that is not there (Tynn #1801).
#[test]
fn the_first_screen_offers_no_choice_and_names_none() {
    let html = setup_html();
    for gone in ["Genie only", "Choose how", "change it later", "Recommended", "data-profile", "class=\"opt"] {
        assert!(!html.contains(gone), "the setup page still has {gone}");
    }
    assert!(html.contains("Your agents run on this computer, and you can reach them from your other devices."), "what is installed is said");
    assert!(html.contains("send({ kind: 'install' })"), "the page asks for the install and names no kind of it");
}

#[test]
fn the_page_fetches_nothing() {
    let html = setup_html();
    for bad in ["src=\"http", "href=\"http", "@import", "url(http", "fetch(", "XMLHttpRequest"] {
        assert!(!html.contains(bad), "the setup page names {bad}");
    }
}

#[test]
fn a_failure_says_what_to_do_in_plain_words_and_keeps_the_launchers_own_for_details() {
    use genie_launcher::ui::failure_view;
    let raw = "This package is not the one asked for (channel dev, this install reads stable). Nothing was installed.";
    let v = failure_view(raw);
    assert_eq!(v["words"], "This installer is for a different Genie channel (dev). Download the stable installer.");
    assert_eq!(v["detail"], raw, "the raw words go under Show details");
    assert_eq!(v["retry"], false, "trying the same installer again cannot help");
    assert_eq!(v["get"], true, "the way forward is the right installer");
    let damaged = failure_view("This package's files do not match its signed manifest (x is not the file its manifest names). Nothing was installed.");
    assert_eq!(damaged["title"], "This installer is damaged");
    // Trying the same damaged installer again cannot help: Get the installer and Close (the coordinator, 2026-11-26).
    assert_eq!(damaged["retry"], false);
    assert_eq!(damaged["get"], true);
    assert_eq!(failure_view("This update's signature is not Genie's. Nothing was installed. (no trusted key signed it)")["get"], true);
    // What failed is the check, however far the steps had got (Tynn #1777): never "Checked that everything is from
    // Genie" above "This installer is damaged". Any other failure is the step that was running.
    let signature = failure_view("This update's signature is not Genie's. Nothing was installed. (no trusted key signed it)");
    for v in [&v, &damaged, &signature] {
        assert_eq!(v["step"], "check", "{}", v["title"]);
    }
    let other = failure_view("the programs folder could not be made");
    assert!(other["step"].is_null(), "the page marks the step that was running");
    assert_eq!(other["retry"], true);
    assert_eq!(other["get"], false);
    assert_eq!(genie_launcher::ui::DOWNLOAD_URL, "https://github.com/Renaissance-Analytics/genie/releases/latest");
    assert_eq!(other["detail"], "the programs folder could not be made");
}

#[test]
fn the_failure_screen_marks_the_failed_step_turns_the_bar_red_and_offers_a_way_forward() {
    let html = setup_html();
    assert_eq!(genie_launcher::ui::failed_labels()["check"], "Couldn’t confirm this package", "the failed step says it failed");
    assert!(html.contains("<use href=\"#i-x\"/>"), "with a red cross");
    assert!(html.contains(".bar.bad .fill{background:var(--bad)}"), "the bar turns red where it stopped");
    assert!(html.contains("id=\"retry\">Try again") && html.contains("id=\"fail-close\">Close"), "Try again and Close");
    assert!(html.contains("id=\"get-installer\">Get the installer"), "Get the installer, when retrying cannot help");
}

#[test]
fn hidden_parts_stay_hidden_whatever_their_display_rule() {
    // The failure actions are `hidden` until a failure, inside `.fail-actions{display:flex}`: the hidden rule must win.
    assert!(setup_html().contains("[hidden]{display:none!important}"));
}

#[test]
fn a_steps_words_follow_its_state() {
    use genie_launcher::ui::step_label;
    // Waiting, running, done: never "Installed" on a row that is still at 2 %.
    assert_eq!(step_label("client", "todo"), "Install Genie");
    assert_eq!(step_label("client", "now"), "Installing Genie…");
    assert_eq!(step_label("client", "done"), "Installed Genie");
    assert_eq!(step_label("check", "now"), "Checking that everything is from Genie…");
    assert_eq!(step_label("check", "done"), "Checked that everything is from Genie");
    assert_eq!(step_label("host", "now"), "Installing the host…");
    assert_eq!(step_label("start", "now"), "Starting the host…");
    assert_eq!(step_label("start", "done"), "Host started");
    for id in ["check", "client", "host", "start"] {
        let words: Vec<&str> = ["todo", "now", "done", "failed"].iter().map(|s| step_label(id, s)).collect();
        assert!(words.iter().all(|w| !w.is_empty()), "{id}: {words:?}");
        let mut unique = words.clone();
        unique.sort();
        unique.dedup();
        assert_eq!(unique.len(), 4, "{id}: each state has its own words: {words:?}");
        assert!(step_label(id, "now").ends_with('…'), "{id}: a running step says it is running");
    }
}

// --- L9: the migration's card (Tynn #1058, the coordinator 2026-11-27) ------------------------------------------------

/// THE MOVE IS NEVER A BLANK SCREEN: from the moment the single app's window closes until the launcher's client opens, a
/// small Wish Orb card says what is happening. Its words, the theme, nothing fetched.
#[test]
fn the_moving_card_says_genie_is_moving_and_the_agents_keep_working() {
    let html = genie_launcher::ui::moving_html();
    assert!(html.contains("Moving Genie to its new launcher…"), "its first words");
    assert!(html.contains("your agents keep working"), "what the person needs to know");
    assert!(!html.contains("/*GENIE_CSS*/") && html.contains("C: Wish Orb"), "direction C's CSS is bundled in");
    assert!(html.contains("@media (prefers-reduced-motion: reduce)"), "reduce motion is honoured");
    for bad in ["src=\"http", "href=\"http", "@import", "url(http", "fetch(", "XMLHttpRequest"] {
        assert!(!html.contains(bad), "the card names {bad}");
    }
}

/// ONE USER-EVENT TYPE FOR EVERY WINDOW LOOP (Tynn #1058, #1514). tao on Windows registers its thread event window class
/// ("Tao Thread Event Target") once per process, its window procedure generic over the loop's user-event type: a second
/// loop of another type in the same process (the launcher after its setup window, or after the moving card) never gets
/// its events. Measured: run 1128-095222-c1428f, the tray panel asked of the resident loop and never received; the Updates
/// window and the questions are the same loop.
#[test]
fn every_window_loop_in_the_launcher_uses_one_user_event_type() {
    let src = std::fs::read_to_string(std::path::Path::new(env!("CARGO_MANIFEST_DIR")).join("src/ui.rs")).unwrap();
    let mut kinds: Vec<&str> = src.match_indices("EventLoopBuilder::<").map(|(i, _)| src[i + "EventLoopBuilder::<".len()..].split('>').next().unwrap()).collect();
    assert!(kinds.len() >= 3, "the setup window, the questions' loop and the moving card: {kinds:?}");
    kinds.sort();
    kinds.dedup();
    assert_eq!(kinds.len(), 1, "every tao event loop in the process takes the same user-event type: {kinds:?}");
}

// --- Tynn #1131: the Updates window never grows past the screen ---------------------------------------------------------

/// THE UPDATES WINDOW FITS THE SCREEN IT OPENS ON (Tynn #1131; the owner on beta.68: "the launcher has UI issues when content
/// grows"). Its page scrolls its own list; the window itself is never taller or wider than the screen's room, a margin left
/// for the taskbar: 1080p at 175% is 1097 x 617 logical, where a 640-high window ran off the bottom with its Update all.
#[test]
fn the_updates_window_fits_the_screen_it_opens_on() {
    use genie_launcher::ui::updates_window_size;
    assert_eq!(updates_window_size(Some((1920.0, 1080.0))), (520.0, 640.0), "room to spare: the mockup's own size");
    assert_eq!(updates_window_size(None), (520.0, 640.0), "no screen known: the mockup's own size");
    assert_eq!(updates_window_size(Some((1097.0, 617.0))), (520.0, 569.0), "1080p at 175%: 48 px under the screen's height");
    assert_eq!(updates_window_size(Some((480.0, 400.0))), (432.0, 360.0), "a tiny screen: as small as the page can be, never past it");
    let (w, h) = updates_window_size(Some((300.0, 300.0)));
    assert!(w <= 300.0 && h <= 300.0, "never larger than the screen itself: {w} x {h}");
}

/// The Updates window is made at that size, from the screen it opens on, never at a fixed 520 x 640.
#[test]
fn the_updates_window_is_made_at_the_size_that_fits() {
    let src = std::fs::read_to_string(std::path::Path::new(env!("CARGO_MANIFEST_DIR")).join("src/ui.rs")).unwrap().replace("\r\n", "\n");
    let at = src.find("Event::UserEvent(Resident::ShowUpdates(ctx))").expect("the ShowUpdates arm");
    let arm = &src[at..at + src[at..].find("match made").expect("its window is made")];
    assert!(arm.contains("updates_window_size("), "the size comes from updates_window_size");
    assert!(!arm.contains("LogicalSize::new(520.0, 640.0)"), "no fixed size in the arm");
}

/// However the Updates window is closed, "Back on the version that worked" on it has been seen (Tynn #1232).
#[test]
fn every_way_of_closing_the_updates_window_dismisses_the_went_back_screen() {
    let src = std::fs::read_to_string(std::path::Path::new(env!("CARGO_MANIFEST_DIR")).join("src/ui.rs")).unwrap().replace("\r\n", "\n");
    assert_eq!(src.matches("updates = None;").count(), 0, "every close goes through updates_closed");
    assert_eq!(src.matches("updates_closed(&mut updates)").count(), 2, "the page's own ×, Later and Esc, and the desktop's close");
    let at = src.find("fn updates_closed(").expect("updates_closed");
    assert!(src[at..at + src[at..].find("\n}\n").unwrap()].contains("dismiss_back()"));
    for kind in ["\"seeUpdates\" =>", "\"openGenie\" =>"] {
        let at = src.find(kind).unwrap_or_else(|| panic!("{kind}"));
        assert!(src[at..].lines().take(2).any(|l| l.contains("dismiss_back()")), "{kind} dismisses it");
    }
}

/// Update all, and Update on the host's row, are asked through `control::update`: the launcher first (Tynn #1234).
#[test]
fn the_updates_window_asks_for_the_launcher_first() {
    let src = std::fs::read_to_string(std::path::Path::new(env!("CARGO_MANIFEST_DIR")).join("src/ui.rs")).unwrap().replace("\r\n", "\n");
    let at = src.find("fn updates_act(").expect("updates_act");
    let act = &src[at..at + src[at..].find("\n}\n").unwrap()];
    let arm = |kind: &str| { let a = act.find(kind).unwrap_or_else(|| panic!("{kind}")); &act[a..a + act[a..].find("\n            }\n").unwrap()] };
    assert!(arm("\"applyAll\" =>").contains("control::update(&ctx, &rest, true)"), "Update all");
    let one = arm("\"apply\" =>");
    assert!(one.contains("== \"host\"") && one.contains("control::update(&ctx, &[Track::Host], true)"), "Update on the host");
}

//! Wall 2 place search: the native read of Open-Meteo's town search, for the Location group in Tools.
//!
//! The web view never calls the search itself. It sends a few words; this asks one fixed host and
//! returns at most five places (name, region, country, two decimal coordinates). Anything the reply
//! gets wrong becomes an empty list or a fixed error word, never the reply's own text. Nothing
//! here logs or returns the words typed.

const HOST_URL: &str = "https://geocoding-api.open-meteo.com/v1/search";
const USER_AGENT: &str = "Ridgeline/0.1 (https://github.com/havenscr/desktop-widget-wall)";
const MAX_RESULTS: usize = 5;
const TEXT_CHARS: usize = 80;

/// One place for the page.
#[derive(Debug, PartialEq, serde::Serialize)]
pub struct Place {
    pub name: String,
    pub region: Option<String>,
    pub country: String,
    pub latitude: f64,
    pub longitude: f64,
}

/// The words to search: trimmed, 2 to 60 characters, no control characters.
pub fn clean_query(raw: &str) -> Result<String, &'static str> {
    let q = raw.trim();
    let n = q.chars().count();
    if !(2..=60).contains(&n) || q.chars().any(char::is_control) {
        return Err("input");
    }
    Ok(q.to_string())
}

/// The search address for already cleaned words (percent-encoded).
pub fn search_url(query: &str) -> String {
    format!("{HOST_URL}?name={}&count={MAX_RESULTS}&language=en&format=json", urlencoding::encode(query))
}

fn text(v: Option<&serde_json::Value>) -> Option<String> {
    let s: String = v?.as_str()?.chars().filter(|c| !c.is_control()).collect();
    let s: String = s.trim().chars().take(TEXT_CHARS).collect();
    let s = s.trim().to_string();
    (!s.is_empty()).then_some(s)
}

fn coordinate(v: Option<&serde_json::Value>, limit: f64) -> Option<f64> {
    let n = v?.as_f64()?;
    (n.is_finite() && n.abs() <= limit).then(|| (n * 100.0).round() / 100.0)
}

/// The places in a reply body; a body of any other shape gives an empty list.
pub fn parse_places(body: &str) -> Vec<Place> {
    let Ok(v) = serde_json::from_str::<serde_json::Value>(body) else { return Vec::new() };
    let Some(items) = v.get("results").and_then(|r| r.as_array()) else { return Vec::new() };
    items
        .iter()
        .filter_map(|p| {
            Some(Place {
                name: text(p.get("name"))?,
                region: text(p.get("admin1")),
                country: text(p.get("country")).unwrap_or_default(),
                latitude: coordinate(p.get("latitude"), 90.0)?,
                longitude: coordinate(p.get("longitude"), 180.0)?,
            })
        })
        .take(MAX_RESULTS)
        .collect()
}

fn fetch(url: &str) -> Result<String, &'static str> {
    let resp = crate::wall2_feeds::agent().get(url).set("User-Agent", USER_AGENT).set("Accept", "application/json").call().map_err(|_| "unavailable")?;
    if !(200..300).contains(&resp.status()) {
        return Err("unavailable");
    }
    let bytes = crate::wall2_feeds::read_body(resp).map_err(|_| "unavailable")?;
    String::from_utf8(bytes).map_err(|_| "unavailable")
}

/// Searches towns by name. The error is `forbidden` (not the wall window), `input` (the words fail the check) or
/// `unavailable` (the search could not be read). Wall 2 only.
#[tauri::command]
pub async fn wall2_place_search(window: tauri::WebviewWindow, query: String) -> Result<Vec<Place>, String> {
    crate::wall2_weather::wall2_only(window.label())?;
    let q = clean_query(&query).map_err(str::to_string)?;
    tauri::async_runtime::spawn_blocking(move || fetch(&search_url(&q)).map(|b| parse_places(&b)).map_err(str::to_string))
        .await
        .map_err(|_| "unavailable".to_string())?
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn the_words_are_checked() {
        assert_eq!(clean_query("  Norwich "), Ok("Norwich".to_string()));
        assert_eq!(clean_query("a"), Err("input"));
        assert_eq!(clean_query("   "), Err("input"));
        assert_eq!(clean_query(&"x".repeat(61)), Err("input"));
        assert!(clean_query(&"x".repeat(60)).is_ok());
        assert_eq!(clean_query("Nor\u{7}wich"), Err("input"));
        assert_eq!(clean_query("Nor\nwich"), Err("input"));
    }

    #[test]
    fn the_address_is_one_fixed_host_with_the_words_encoded() {
        let u = search_url("Saint & Co/x y");
        assert!(u.starts_with("https://geocoding-api.open-meteo.com/v1/search?name=Saint%20%26%20Co%2Fx%20y&count=5&"));
        assert!(!u.contains(' ') && !u.contains("Co/x"));
    }

    #[test]
    fn places_are_trimmed_rounded_and_capped_at_five() {
        let body = r#"{"results":[
            {"name":" Testville ","admin1":"Northshire","country":"Exampleland","latitude":12.3456,"longitude":-56.7891},
            {"name":"Nowhere","latitude":0,"longitude":0},
            {"name":"Bad\u0007Name","admin1":"R","country":"C","latitude":1.005,"longitude":2},
            {"name":"North","latitude":91,"longitude":0},
            {"name":"East","latitude":0,"longitude":181},
            {"name":"","latitude":1,"longitude":1},
            {"latitude":1,"longitude":1},
            {"name":"Four","latitude":1,"longitude":1},
            {"name":"Five","latitude":1,"longitude":1},
            {"name":"Six","latitude":1,"longitude":1},
            {"name":"Seven","latitude":1,"longitude":1}]}"#;
        let got = parse_places(body);
        assert_eq!(got.len(), 5);
        assert_eq!(got[0], Place { name: "Testville".into(), region: Some("Northshire".into()), country: "Exampleland".into(), latitude: 12.35, longitude: -56.79 });
        assert_eq!(got[1].region, None);
        assert_eq!(got[1].country, "");
        assert_eq!(got[2].name, "BadName");
        let long = format!(r#"{{"results":[{{"name":"{}","latitude":1,"longitude":1}}]}}"#, "n".repeat(200));
        assert_eq!(parse_places(&long)[0].name.chars().count(), 80);
    }

    #[test]
    fn an_odd_reply_is_an_empty_list() {
        for body in ["", "not json", "[]", "{}", r#"{"results":null}"#, r#"{"results":"x"}"#, r#"{"results":[1,"a",null]}"#, r#"{"error":true,"reason":"secret words"}"#] {
            assert!(parse_places(body).is_empty());
        }
    }

    #[test]
    fn only_the_second_window_may_search() {
        assert_eq!(crate::wall2_weather::wall2_only("main"), Err("forbidden".to_string()));
    }
}

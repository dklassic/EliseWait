mod rules;

use trash_core::SearchIndex;
use wasm_bindgen::prelude::*;

#[wasm_bindgen]
pub struct Dictionary(SearchIndex);

#[wasm_bindgen]
impl Dictionary {
    #[wasm_bindgen(constructor)]
    pub fn new(index: &str) -> Result<Dictionary, JsError> {
        Ok(Dictionary(serde_json::from_str(index)?))
    }

    pub fn find(&self, query: &str, limit: usize) -> Result<String, JsError> {
        self.find_with_phonetics(query, limit, true)
    }

    /// Run the same search without inferred readings for release comparisons.
    pub fn find_with_phonetics(
        &self,
        query: &str,
        limit: usize,
        enabled: bool,
    ) -> Result<String, JsError> {
        let rows: Vec<_> = self.0.search_with_phonetics(query, limit.min(100), enabled).into_iter().map(|hit| {
            serde_json::json!({"id": hit.item_id, "suggestion": hit.kind.is_suggestion(), "term": hit.matched_term})
        }).collect();
        Ok(serde_json::to_string(&rows)?)
    }
}

#[cfg(target_arch = "wasm32")]
#[wasm_bindgen(start)]
pub fn mount() {
    use leptos::prelude::*;
    leptos::mount::mount_to_body(|| {
        view! {
            <a class="skip" href="#content" id="skip">"跳至內容"</a>
            <header><div class="bar wrap">
                <a class="brand" id="brand" href="#home" aria-label="愛麗絲，小等一下！ · Elise, Wait!">
                    <span class="brand-icon" aria-hidden="true">"♻"</span>
                    <span><b lang="zh-Hant-TW">"愛麗絲，小等一下！"</b><small lang="en">"Elise, Wait!"</small></span>
                </a>
                <nav id="navigation" aria-label="服務"></nav>
                <div class="preferences">
                    <a class="area-link" id="area" href="#home?location=choose">
                        <span data-icon="pin" aria-hidden="true"></span>
                        <span class="area-label"><small id="area-city"></small><strong id="area-place"></strong></span>
                    </a>
                    <button id="language" type="button" class="language">"English"</button>
                </div>
            </div></header>
            <main class="wrap" id="content" tabindex="-1">
                <div id="location-page" hidden></div>
                <div id="home-page" hidden></div>
                <section id="saved-stops-page" hidden></section>
                <section id="reminders-page" hidden></section>
                <div id="bulky-page" hidden></div>
                <div id="schedule-page" hidden></div>
                <div id="guide" hidden>
                    <div class="guide-browser">
                        <section class="hero">
                            <h1 id="guide-title"></h1>
                            <form id="search-form" role="search">
                                <span data-icon="search"></span>
                                <input id="query" autocomplete="off" maxlength="120" type="search" disabled=true/>
                                <button class="submit" id="submit" type="submit"></button>
                            </form>
                        </section>
                        <section id="matches" class="block" aria-live="polite"></section>
                        <section id="browse" class="block"></section>
                    </div>
                    <div class="guide-reading">
                        <section id="answer" class="block"></section>
                        <section id="sort-steps" class="block" aria-labelledby="sort-question"></section>
                    </div>
                </div>
                <div id="place-finder" hidden>
                    <h1 id="place-title"></h1>
                    <nav id="place-types"></nav>
                </div>
                <div id="places" hidden></div>
                <article id="install-page" hidden></article>
                <div id="credits" hidden></div>
            </main>
            <footer><div class="wrap">
                <section aria-labelledby="install-link"><a id="install-link" href="#install"></a></section>
                <a id="credit-link" href="#sources"></a>
                <a id="repository-link"></a>
            </div></footer>
        }
    });
}

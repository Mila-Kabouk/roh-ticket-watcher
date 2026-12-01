"""One bounded, unsigned-in browser read. No seats selected or access checks bypassed."""
import json
import sys
import shutil
from pathlib import Path
from playwright.sync_api import sync_playwright

URLS = {
    "eurotrash": "https://www.youngvic.org/whats-on/eurotrash/",
    "virginia-woolf": "https://ticketing.sohoplace.org/shop/tickets/series/SPVWF01M/whos-afraid-of-virginia-woolf-2020502",
}

def main():
    out = Path("browser-probe")
    out.mkdir(exist_ok=True)
    with sync_playwright() as p:
        chrome = '/Applications/Google Chrome.app/Contents/MacOS/Google Chrome' if sys.platform == 'darwin' else shutil.which('google-chrome')
        browser = p.chromium.launch(executable_path=chrome, headless=sys.platform != 'darwin')
        context = browser.new_context(locale="en-GB", timezone_id="Europe/London")
        for name, url in URLS.items():
            page = context.new_page()
            try:
                response = page.goto(url, wait_until="domcontentloaded", timeout=45000)
                # Wait only for the normal application to render; do not solve challenges.
                page.wait_for_timeout(8000)
                text = page.locator("body").inner_text()
                blocked = response.status in (401,403,429) or any(
                    s in text.lower() for s in ("verify you are human", "just a moment", "access denied", "waiting room")
                )
                print(json.dumps({"provider":name, "status":response.status, "title":page.title(), "blocked":blocked, "text":text[:16000]}, ensure_ascii=False), flush=True)
                (out / f"{name}.html").write_text(page.content())
                page.screenshot(path=str(out / f"{name}.png"), full_page=True)
                # Only public app asset URLs, never cookies or request headers.
                print(json.dumps({"provider":name,"scripts":page.locator("script[src]").evaluate_all("nodes => nodes.map(n => n.src)")}), flush=True)
            except Exception as exc:
                print(json.dumps({"provider":name,"error":type(exc).__name__,"detail":str(exc)[:500]}), flush=True)
            finally:
                page.close()
        browser.close()

if __name__ == "__main__":
    main()

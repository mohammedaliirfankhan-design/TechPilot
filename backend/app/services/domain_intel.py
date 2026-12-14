"""
Website classification for the Network Security page.

Answers one question per domain: is it risky, unnecessary for work,
background Windows/Microsoft traffic, or ordinary?

Sources
-------
Risky (exact host match only):
  - abuse.ch URLhaus host file  - hosts currently serving malware
                                  (needs an abuse.ch Auth-Key: URLHAUS_AUTH_KEY,
                                  or the MalwareBazaar key from the same account)
  - OpenPhish community feed    - active phishing pages
Unnecessary (company policy: social media, video streaming,
gaming & gambling, adult content):
  - curated list of major platforms below (matches all subdomains)
  - StevenBlack/hosts category lists (MIT licence; exact host match)

Lists are downloaded in a background thread at start-up and refreshed
every 24 hours. If a download fails, the built-in lists still work and
the last good copy is kept.
"""

from __future__ import annotations

import csv
import io
import logging
import os
import threading
import time
import urllib.request
import zipfile
from datetime import datetime, timezone
from urllib.parse import urlparse

logger = logging.getLogger(__name__)

REFRESH_SECONDS = 24 * 60 * 60
DOWNLOAD_TIMEOUT_SECONDS = 60
MAX_LIST_BYTES = 40 * 1024 * 1024

RISK_RISKY = "risky"
RISK_UNNECESSARY = "unnecessary"
RISK_OK = "ok"

CATEGORY_LABELS = {
    "malware": "Malware",
    "phishing": "Phishing",
    "adult": "Adult content",
    "gambling": "Gambling",
    "gaming": "Gaming",
    "social": "Social media",
    "streaming": "Video & streaming",
    "system": "Windows & Microsoft services",
    "own": "TechAIPILOT",
    "ads": "Ads & trackers",
    "other": "Other",
}

# ---------------------------------------------------------
# Built-in lists (match the domain and all of its subdomains)
# ---------------------------------------------------------

_CURATED: dict[str, set[str]] = {
    "social": {
        "facebook.com", "fb.com", "fbcdn.net", "fbsbx.com", "messenger.com",
        "instagram.com", "cdninstagram.com", "threads.net",
        "twitter.com", "x.com", "twimg.com", "t.co",
        "tiktok.com", "tiktokcdn.com", "tiktokv.com", "tiktokcdn-eu.com",
        "snapchat.com", "sc-cdn.net", "reddit.com", "redd.it", "redditmedia.com",
        "redditstatic.com", "pinterest.com", "pinimg.com", "tumblr.com",
        "discord.com", "discordapp.com", "discord.gg", "discordapp.net",
        "telegram.org", "t.me", "sharechat.com", "mojapp.in", "quora.com",
    },
    "streaming": {
        "youtube.com", "youtu.be", "ytimg.com", "googlevideo.com",
        "youtube-nocookie.com", "youtubei.googleapis.com",
        "netflix.com", "nflxvideo.net", "nflximg.net", "nflxso.net", "nflxext.com",
        "primevideo.com", "aiv-cdn.net", "aiv-delivery.net",
        "hotstar.com", "jiohotstar.com", "jiocinema.com", "sonyliv.com", "zee5.com",
        "disneyplus.com", "hulu.com", "twitch.tv", "ttvnw.net", "jtvnw.net",
        "spotify.com", "scdn.co", "spotifycdn.com", "gaana.com", "jiosaavn.com",
        "wynk.in", "mxplayer.in", "crunchyroll.com", "dailymotion.com",
        "soundcloud.com", "sndcdn.com",
    },
    "gaming": {
        "steampowered.com", "steamcommunity.com", "steamstatic.com",
        "steamcontent.com", "epicgames.com", "epicgames.dev",
        "riotgames.com", "leagueoflegends.com", "playvalorant.com",
        "ea.com", "origin.com", "battle.net", "blizzard.com",
        "roblox.com", "rbxcdn.com", "minecraft.net", "chess.com", "lichess.org",
        "miniclip.com", "poki.com", "crazygames.com", "pubg.com", "krafton.com",
        "garena.com", "ubisoft.com", "rockstargames.com", "playstation.com",
        "nintendo.com", "gog.com", "itch.io", "friv.com",
    },
    "gambling": {
        "bet365.com", "betway.com", "1xbet.com", "parimatch.com", "stake.com",
        "dafabet.com", "10cric.com", "fun88.com", "betfair.com",
        "williamhill.com", "pokerstars.com", "dream11.com", "my11circle.com",
        "rummycircle.com", "jungleerummy.com", "pokerbaazi.com", "adda52.com",
        "winzogames.com", "mpl.live", "mplgaming.com", "a23.com",
    },
    "adult": {
        "pornhub.com", "xvideos.com", "xnxx.com", "xhamster.com", "redtube.com",
        "youporn.com", "onlyfans.com", "chaturbate.com", "stripchat.com",
        "spankbang.com", "eporner.com", "brazzers.com", "livejasmin.com",
    },
    "system": {
        "microsoft.com", "windows.com", "windowsupdate.com", "live.com",
        "office.com", "office.net", "office365.com", "microsoftonline.com",
        "msftauth.net", "msauth.net", "msftncsi.com", "msedge.net",
        "azure.com", "azureedge.net", "azurefd.net", "trafficmanager.net",
        "msn.com", "bing.com", "bing.net", "skype.com", "sharepoint.com",
        "onedrive.com", "msocsp.com", "digicert.com", "pki.goog",
        "gstatic.com", "googleapis.com", "msecnd.net", "windows.net",
        "xboxlive.com",
    },
}

# Major ad and tracking networks (match all subdomains). Pages load
# these on their own; the person did not choose to visit them.
_ADS = {
    "doubleclick.net", "googlesyndication.com", "googleadservices.com",
    "google-analytics.com", "googletagmanager.com", "googletagservices.com",
    "adservice.google.com", "2mdn.net", "admob.com",
    "rubiconproject.com", "stickyadstv.com", "pubmatic.com", "openx.net",
    "adnxs.com", "criteo.com", "criteo.net", "taboola.com", "outbrain.com",
    "scorecardresearch.com", "amazon-adsystem.com", "adsrvr.org",
    "casalemedia.com", "moatads.com", "doubleverify.com", "adsafeprotected.com",
    "quantserve.com", "quantcount.com", "bidswitch.net", "smartadserver.com",
    "teads.tv", "yieldmo.com", "sharethrough.com", "33across.com",
    "lijit.com", "sovrn.com", "contextweb.com", "indexww.com",
    "media.net", "adform.net", "rlcdn.com", "demdex.net", "omtrdc.net",
    "everesttech.net", "bluekai.com", "krxd.net", "agkn.com",
    "hotjar.com", "clarity.ms", "mixpanel.com", "segment.io",
    "branch.io", "appsflyer.com", "adjust.com", "onesignal.com",
    "protechts.net", "perimeterx.net", "inmobi.com", "vdo.ai",
    "facebook.net", "connect.facebook.net", "ads-twitter.com",
    "analytics.tiktok.com", "ads.linkedin.com", "px.ads.linkedin.com",
}

# Work tools that some social lists include. Never flagged.
_WORK_ALLOWED = {
    "linkedin.com", "licdn.com", "whatsapp.com", "whatsapp.net",
    "slack.com", "zoom.us", "teams.microsoft.com",
}

# Big platforms and CDNs: never mark these hosts risky, even if a feed lists
# one of their addresses (that would flag everybody who uses them).
_NEVER_RISKY = {
    "google.com", "googleapis.com", "gstatic.com", "googleusercontent.com",
    "microsoft.com", "windows.com", "live.com", "office.com", "sharepoint.com",
    "github.com", "githubusercontent.com", "gitlab.com",
    "amazonaws.com", "cloudfront.net", "azureedge.net", "windows.net",
    "apple.com", "icloud.com", "cloudflare.com", "dropbox.com",
    "akamaihd.net", "akamaized.net", "fastly.net",
}

# Free website hosting where every customer gets their own name
# (evil-page.github.io). The platform itself (github.io, www.github.io) is
# never flagged, but one customer's site CAN be, when an exact listing in a
# feed names it. Attackers do host phishing pages on exactly these platforms.
_SHARED_HOSTING = {
    "github.io", "onrender.com", "web.app", "firebaseapp.com",
    "weebly.com", "wixsite.com",
}


def _shared_platform(domain: str) -> str | None:
    """The shared-hosting platform a customer site lives on, or None."""
    for suffix in _SHARED_HOSTING:
        if domain.endswith("." + suffix) and domain != "www." + suffix:
            return suffix

    return None


def _feed_listing_counts(domain: str) -> bool:
    """Whether a feed listing may mark this host risky."""
    if _in_set(domain, _NEVER_RISKY):
        return False

    # The platform's own address (github.io, www.github.io) is never flagged.
    for suffix in _SHARED_HOSTING:
        if domain == suffix or domain == "www." + suffix:
            return False

    return True

# The company's own services: this console and its API. They stay out of the
# website list like background traffic, but under their own name instead of
# "Windows & Microsoft services". Other websites hosted on Render are ordinary
# websites and show up normally. If the services move, set
# TECHAIPILOT_OWN_HOSTS to a comma-separated list of their host names.
_DEFAULT_OWN_HOSTS = (
    "techaipilot-api.unionsysinfotech.com,"
    "techaipilot-api.onrender.com,techaipilot-frontend.onrender.com"
)


def _own_hosts() -> set[str]:
    raw = os.getenv("TECHAIPILOT_OWN_HOSTS") or _DEFAULT_OWN_HOSTS

    return {h.strip().lower().rstrip(".") for h in raw.split(",") if h.strip()}


# abuse.ch retired the free public URLhaus host file (HTTP 410 Gone, Dec 2026).
# Its data now comes from the Auth-Key download area. The same abuse.ch account
# key works for URLhaus and MalwareBazaar, so the MalwareBazaar key is reused
# when URLHAUS_AUTH_KEY is not set. "{key}" is filled in at download time and
# never written to logs or to the status endpoint.
# hostfile.txt holds only hosts serving malware right now (~15 KB, seconds to
# download). The CSV exports (recent.csv, online.csv) also work with the
# "urlhaus_csv" format below, but are 7-12 MB and abuse.ch serves them slowly.
URLHAUS_EXPORT_URL = "https://urlhaus-api.abuse.ch/v2/files/exports/{key}/hostfile.txt"
URLHAUS_SOURCE_NAME = "abuse.ch URLhaus (host file)"


def _urlhaus_key() -> str:
    return (
        os.getenv("URLHAUS_AUTH_KEY")
        or os.getenv("MALWAREBAZAAR_AUTH_KEY")
        or ""
    ).strip()


# Downloadable lists: (category, url, format)
_FEEDS = [
    ("malware", URLHAUS_EXPORT_URL, "hosts"),
    ("phishing", "https://openphish.com/feed.txt", "urls"),
    ("adult", "https://raw.githubusercontent.com/StevenBlack/hosts/master/extensions/porn/clefspeare13/hosts", "hosts"),
    ("adult", "https://raw.githubusercontent.com/StevenBlack/hosts/master/extensions/porn/sinfonietta/hosts", "hosts"),
    ("gambling", "https://raw.githubusercontent.com/StevenBlack/hosts/master/extensions/gambling/sinfonietta/hosts", "hosts"),
    ("social", "https://raw.githubusercontent.com/StevenBlack/hosts/master/extensions/social/sinfonietta/hosts", "hosts"),
    ("ads", "https://raw.githubusercontent.com/StevenBlack/hosts/master/hosts", "hosts"),
]

_lock = threading.Lock()
_exact: dict[str, dict[str, str]] = {}   # category -> {host: category}
_status: dict = {
    "loaded_at": None,
    "sources": {},
}
_started = False


# ---------------------------------------------------------
# Loading
# ---------------------------------------------------------

def _download(url: str) -> str:
    request = urllib.request.Request(
        url,
        headers={"User-Agent": "TechAIPILOT/1.0 (+network-security)"},
    )
    with urllib.request.urlopen(request, timeout=DOWNLOAD_TIMEOUT_SECONDS) as response:
        data = response.read(MAX_LIST_BYTES + 1)
    if len(data) > MAX_LIST_BYTES:
        raise ValueError("list too large")

    # Some abuse.ch exports are served zipped: read the first file inside.
    if data[:2] == b"PK":
        with zipfile.ZipFile(io.BytesIO(data)) as archive:
            names = [n for n in archive.namelist() if not n.endswith("/")]
            if not names:
                raise ValueError("empty zip")
            if archive.getinfo(names[0]).file_size > MAX_LIST_BYTES:
                raise ValueError("list too large")
            data = archive.read(names[0])

    return data.decode("utf-8", errors="replace")


def _clean_host(host: str) -> str:
    host = host.strip().lower().rstrip(".")
    if host and "." in host and host not in ("localhost", "0.0.0.0"):
        return host
    return ""


def _parse_urlhaus_csv(text: str) -> set[str]:
    """
    URLhaus CSV export: comment lines start with '#', then rows like
    "id","dateadded","url","url_status","last_online","threat","tags",...
    Only URLs that are still online count, so a host that was cleaned up
    weeks ago is not flagged.
    """

    hosts: set[str] = set()
    rows = (line for line in text.splitlines() if line.strip() and not line.lstrip().startswith("#"))

    for row in csv.reader(rows):
        url = next((cell for cell in row if cell.startswith(("http://", "https://"))), None)
        if not url:
            continue

        statuses = {cell.strip().lower() for cell in row}
        if "offline" in statuses and "online" not in statuses:
            continue

        try:
            host = _clean_host(urlparse(url).hostname or "")
        except ValueError:
            continue
        if host:
            hosts.add(host)

    return hosts


def _parse(text: str, fmt: str) -> set[str]:
    if fmt == "urlhaus_csv":
        return _parse_urlhaus_csv(text)

    hosts: set[str] = set()

    for line in text.splitlines():
        line = line.strip()
        if not line or line.startswith("#"):
            continue

        if fmt == "urls":
            host = urlparse(line).hostname or ""
        else:
            parts = line.split()
            host = parts[1] if len(parts) >= 2 else parts[0]

        host = _clean_host(host)
        if host:
            hosts.add(host)

    return hosts


def refresh_lists() -> None:
    new_exact: dict[str, set[str]] = {}
    sources: dict = {}

    for category, url, fmt in _FEEDS:
        # Name shown in logs and the status endpoint (never contains a key).
        name = URLHAUS_SOURCE_NAME if url == URLHAUS_EXPORT_URL else url

        if url == URLHAUS_EXPORT_URL:
            key = _urlhaus_key()
            if not key:
                logger.info(
                    "Skipping %s: set URLHAUS_AUTH_KEY (or MALWAREBAZAAR_AUTH_KEY)",
                    name,
                )
                sources[name] = {"category": category, "count": 0, "ok": False, "reason": "no Auth-Key"}
                continue
            url = url.format(key=key)

        try:
            hosts = _parse(_download(url), fmt)
            new_exact.setdefault(category, set()).update(hosts)
            sources[name] = {"category": category, "count": len(hosts), "ok": True}
        except Exception as exc:  # keep going with the other lists
            # The error text can repeat the URL; strip the key out of it.
            message = str(exc)
            key = _urlhaus_key()
            if key:
                message = message.replace(key, "***")
            logger.warning("Domain list download failed for %s: %s", name, message)
            sources[name] = {"category": category, "count": 0, "ok": False}

    with _lock:
        for category, hosts in new_exact.items():
            if hosts:
                _exact[category] = hosts
        _status["loaded_at"] = datetime.now(timezone.utc).isoformat()
        _status["sources"] = sources

    logger.info(
        "Domain lists refreshed: %s",
        {c: len(h) for c, h in _exact.items()},
    )


def _refresh_loop() -> None:
    while True:
        try:
            refresh_lists()
        except Exception as exc:
            logger.warning("Domain list refresh failed: %s", exc)
        time.sleep(REFRESH_SECONDS)


def start_domain_intel() -> None:
    """Start the background list refresher once per process."""

    global _started

    with _lock:
        if _started:
            return
        _started = True

    threading.Thread(
        target=_refresh_loop,
        daemon=True,
        name="domain-intel",
    ).start()


def intel_status() -> dict:
    with _lock:
        return {
            "loaded_at": _status["loaded_at"],
            "sources": dict(_status["sources"]),
            "counts": {c: len(h) for c, h in _exact.items()},
        }


# ---------------------------------------------------------
# Classification
# ---------------------------------------------------------

def _parents(domain: str) -> list[str]:
    """www.a.example.com -> [www.a.example.com, a.example.com, example.com]"""
    labels = domain.split(".")
    return [".".join(labels[i:]) for i in range(len(labels) - 1)]


def _in_set(domain: str, names: set[str]) -> bool:
    return any(p in names for p in _parents(domain))


def classify(domain: str) -> tuple[str, str, str | None]:
    """
    Return (category, risk, reason) for a domain name.
    """

    start_domain_intel()

    domain = (domain or "").strip().lower().rstrip(".")
    bare = domain[4:] if domain.startswith("www.") else domain

    # The company's own services (see _own_hosts).
    if domain in _own_hosts() or bare in _own_hosts():
        return "own", RISK_OK, None

    with _lock:
        exact = _exact

        # 1. Dangerous: exact host only. Big platforms are never flagged; a
        #    single customer site on a shared host can be.
        if _feed_listing_counts(domain):
            note = " (one site on a shared platform)" if _shared_platform(bare) else ""

            if domain in exact.get("malware", ()) or bare in exact.get("malware", ()):
                return "malware", RISK_RISKY, "Listed by abuse.ch URLhaus as serving malware" + note
            if domain in exact.get("phishing", ()) or bare in exact.get("phishing", ()):
                return "phishing", RISK_RISKY, "Listed by OpenPhish as an active phishing site" + note

        # 2. Work tools that some lists call social media (but their
        #    ad servers still count as ads).
        if _in_set(domain, _WORK_ALLOWED) and not _in_set(domain, _ADS):
            return "other", RISK_OK, None

        # 3. Known ad networks (before policy lists, which include some
        #    ad servers of the platforms they cover).
        if _in_set(domain, _ADS):
            return "ads", RISK_OK, None

        # 4. Company policy categories.
        for category in ("adult", "gambling", "gaming", "social", "streaming"):
            if _in_set(domain, _CURATED[category]) or domain in exact.get(category, ()) or bare in exact.get(category, ()):
                return category, RISK_UNNECESSARY, f"{CATEGORY_LABELS[category]} is not needed for work"

        # 5. Other ads and trackers loaded by pages (shown as a count only).
        if domain in exact.get("ads", ()):
            return "ads", RISK_OK, None

    # 6. Background Windows / Microsoft traffic.
    if _in_set(domain, _CURATED["system"]):
        return "system", RISK_OK, None

    return "other", RISK_OK, None

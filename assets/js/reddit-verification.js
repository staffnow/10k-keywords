/*
 * Reddit verification UI.
 * The existing page should call mount() only after a keyword has been claimed.
 * Do not treat localStorage or a typed username as proof of eligibility.
 */
(() => {
  "use strict";

  const MIN_KARMA = 30;
  let config = null;
  let overlay = null;
  let statusEl = null;

  function buildModal() {
    if (overlay) return;
    overlay = document.createElement("div");
    overlay.className = "rv-overlay";
    overlay.hidden = true;
    overlay.id = "redditVerificationOverlay";
    overlay.setAttribute("role", "dialog");
    overlay.setAttribute("aria-modal", "true");
    overlay.setAttribute("aria-labelledby", "rvTitle");
    overlay.innerHTML = `
      <section class="rv-modal">
        <button class="rv-close" type="button" aria-label="Close">×</button>
        <div class="rv-kicker">Account eligibility</div>
        <h2 id="rvTitle">Verify your Reddit account</h2>
        <p>Sign in with Reddit so we can confirm your account and check that it meets the minimum requirement of <strong>${MIN_KARMA} total karma</strong>.</p>
        <div class="rv-status" id="rvStatus" role="status" aria-live="polite"></div>
        <button class="rv-button" id="rvStart" type="button">Continue with Reddit</button>
        <button class="rv-button rv-button-secondary" id="rvRetry" type="button" hidden>Check verification status</button>
      </section>`;
    document.body.appendChild(overlay);
    statusEl = overlay.querySelector("#rvStatus");
    overlay.querySelector(".rv-close").addEventListener("click", close);
    overlay.querySelector("#rvStart").addEventListener("click", startOAuth);
    overlay.querySelector("#rvRetry").addEventListener("click", checkStatus);
  }

  function show() { buildModal(); overlay.hidden = false; }
  function close() { if (overlay) overlay.hidden = true; }
  function status(message, kind = "info") {
    statusEl.textContent = message;
    statusEl.dataset.kind = kind;
  }

  async function startOAuth() {
    const button = overlay.querySelector("#rvStart");
    button.disabled = true;
    status("Redirecting to Reddit for secure account sign-in…");
    try {
      const url = new URL("/auth/reddit/start", config.apiBase);
      url.searchParams.set("return_to", config.callbackUrl || window.location.href.split("#")[0]);
      window.location.assign(url.toString());
    } catch (e) {
      button.disabled = false;
      status("Unable to start Reddit verification. Please try again.", "error");
    }
  }

  async function checkStatus() {
    const token = sessionStorage.getItem("rv_session");
    if (!token) {
      status("No active verification session was found. Please sign in with Reddit.", "error");
      overlay.querySelector("#rvStart").hidden = false;
      return;
    }
    status("Checking your Reddit verification…");
    try {
      const response = await fetch(new URL("/api/verification/status", config.apiBase), {
        headers: { Authorization: `Bearer ${token}` }
      });
      const result = await response.json();
      if (!response.ok) throw new Error(result.error || "Verification status unavailable.");
      if (result.status === "eligible" && Number(result.totalKarma) >= MIN_KARMA) {
        status(`Verified: u/${result.username} has ${result.totalKarma} total karma. Your prompt functions are now unlocked.`, "success");
        config.onEligible?.(result);
        close();
      } else if (result.status === "ineligible") {
        status(`You're not eligible to participate yet. Your account has ${result.totalKarma} total karma; at least ${MIN_KARMA} is required. Your keyword remains reserved.`, "error");
        config.onIneligible?.(result);
        overlay.querySelector("#rvStart").hidden = true;
      } else {
        status("We couldn't confirm your eligibility. Please try again.", "error");
      }
    } catch (error) {
      status(error.message || "Unable to verify your account. Please retry.", "error");
    }
  }

  function consumeCallbackToken() {
    const hash = new URLSearchParams(window.location.hash.slice(1));
    const token = hash.get("reddit_session");
    const authError = hash.get("reddit_error");
    if (token) {
      sessionStorage.setItem("rv_session", token);
      history.replaceState(null, "", window.location.pathname + window.location.search);
      show();
      overlay.querySelector("#rvStart").hidden = true;
      overlay.querySelector("#rvRetry").hidden = false;
      status("Reddit sign-in completed. Checking karma…");
      checkStatus();
    } else if (authError) {
      history.replaceState(null, "", window.location.pathname + window.location.search);
      show();
      status("Reddit sign-in was not completed. Please try again.", "error");
    }
  }

  window.RedditVerification = {
    mount(options) {
      config = {
        apiBase: String(options.apiBase || "").replace(/\/$/, ""),
        callbackUrl: options.callbackUrl || window.location.href.split("#")[0],
        onEligible: options.onEligible,
        onIneligible: options.onIneligible
      };
      if (!config.apiBase) throw new Error("RedditVerification requires apiBase.");
      buildModal();
      const hash = new URLSearchParams(window.location.hash.slice(1));
      if (hash.has("reddit_session") || hash.has("reddit_error")) {
        consumeCallbackToken();
      } else if (sessionStorage.getItem("rv_session")) {
        show();
        overlay.querySelector("#rvStart").hidden = true;
        overlay.querySelector("#rvRetry").hidden = false;
        status("Restoring your verification status…");
        checkStatus();
      }
    },
    open() { if (!config) throw new Error("Call mount() first."); show(); },
    checkStatus
  };
})();

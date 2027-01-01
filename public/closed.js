// The sign-in form on the page shown once the monthly traffic limit is reached (closed.html).
(() => {
  "use strict";
  const FLAG = "binder-signed-in-while-closed";
  const form = document.querySelector("form"), msg = form.querySelector("[role=alert]"), button = form.querySelector("button");
  // Signed in a moment ago and still here: the account isn't an administrator.
  const at = Number(sessionStorage.getItem(FLAG));
  sessionStorage.removeItem(FLAG);
  if (Date.now() - at < 60000) msg.textContent = "You're signed in, but only administrators can use this for now.";

  form.addEventListener("submit", async e => {
    e.preventDefault();
    button.disabled = true;
    msg.textContent = "";
    try {
      const r = await fetch("api/auth/login", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ username: form.username.value, password: form.password.value }),
      });
      const data = await r.json();
      if (!r.ok) msg.textContent = data.error;
      else if (data.status === "change") msg.textContent = "Your password has to be changed first. Do that after the binder reopens.";
      else {
        sessionStorage.setItem(FLAG, Date.now());
        location.reload();
        return;
      }
    } catch {
      msg.textContent = "Couldn't sign in. Check your connection and try again.";
    }
    button.disabled = false;
  });
})();

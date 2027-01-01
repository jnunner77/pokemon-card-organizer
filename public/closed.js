// The sign-in form on the page shown once the monthly traffic limit is reached (closed.html).
(() => {
  "use strict";
  const FLAG = "binder-signed-in-while-closed";
  const form = document.querySelector("form"), msg = form.querySelector("[role=alert]"), button = form.querySelector("button");
  // Signed in a moment ago and still here: the account isn't an administrator.
  const at = Number(sessionStorage.getItem(FLAG));
  sessionStorage.removeItem(FLAG);
  if (Date.now() - at < 60000) msg.textContent = "You're signed in, but only administrators can use this for now.";

  const fields = form.elements, change = document.getElementById("change");

  form.addEventListener("submit", async e => {
    e.preventDefault();
    // A temporary password has to be changed to get in: the new one's fields are showing.
    const changing = !change.disabled;
    const username = fields.username.value, password = fields.password.value, newPassword = fields.new.value;
    if (changing && newPassword !== fields.again.value) {
      msg.textContent = "The two passwords don't match.";
      return;
    }
    button.disabled = true;
    msg.textContent = "";
    try {
      const r = await fetch(changing ? "api/auth/password" : "api/auth/login", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify(changing ? { username, currentPassword: password, newPassword } : { username, password }),
      });
      const data = await r.json();
      if (!r.ok) msg.textContent = data.error;
      else if (data.status === "change") {
        change.hidden = change.disabled = false;
        fields.username.readOnly = fields.password.readOnly = true;
        fields.new.focus();
        msg.textContent = "Choose a new password to continue.";
      } else {
        sessionStorage.setItem(FLAG, Date.now());
        // A <base> means this is a nested address with no page of its own: go to the app instead.
        const base = document.querySelector("base");
        if (base) location.replace(base.href);
        else location.reload();
        return;
      }
    } catch {
      msg.textContent = "Couldn't sign in. Check your connection and try again.";
    }
    button.disabled = false;
  });
})();

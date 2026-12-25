import { HttpError } from "./http.mjs";

const SUBJECT = "Svara sign-in code";

export async function sendCode(env, email, code) {
  const text =
    code +
    "\n\nEnter this code in Svara to sign in. It expires in 10 minutes.\n\nIf you did not ask for it, you can ignore this email.\n";
  const unset = () =>
    new HttpError(503, "Sign-in email is not set up yet.", "mail");
  switch (env.MAIL_PROVIDER) {
    case "memory":
      if (!Array.isArray(env.MAILBOX)) throw unset();
      env.MAILBOX.push({ to: email, subject: SUBJECT, text });
      return;
    case "log":
      if (env.DEV !== "1") throw unset();
      console.log(`[mail] to ${email}\n${SUBJECT}\n${text}`);
      return;
    case "cloudflare":
      await env.EMAIL.send({
        to: email,
        from: env.MAIL_FROM,
        subject: SUBJECT,
        text,
      });
      return;
    case "resend": {
      const res = await fetch("https://api.resend.com/emails", {
        method: "POST",
        headers: {
          Authorization: `Bearer ${env.RESEND_API_KEY}`,
          "Content-Type": "application/json",
        },
        body: JSON.stringify({
          from: env.MAIL_FROM,
          to: [email],
          subject: SUBJECT,
          text,
        }),
      });
      if (!res.ok)
        throw new HttpError(
          502,
          "Could not send the email. Try again.",
          "mail",
        );
      return;
    }
    default:
      throw unset();
  }
}

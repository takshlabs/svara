import { HttpError } from "./http.mjs";

export const SIGN_IN_PURPOSES = ["signin", "signup", "reset"];

const IGNORE = "If you did not ask for it, you can ignore this email.";

// The code is always the first line of the text.
const WORDING = {
  delete: { subject: "Srāva account deletion code", body: "Enter this code to delete your Srāva account. The code expires in 10 minutes." },
  "set-password": { subject: "Srāva password setup code", body: "Enter this code to add a password to your account. The code expires in 10 minutes." },
  signin: {
    subject: "Svara sign-in code",
    body: `Enter this code in Svara to sign in. It expires in 10 minutes.\n\n${IGNORE}`,
  },
  signup: {
    subject: "Svara account code",
    body: `Enter this code in Svara to create your account. It expires in 10 minutes.\n\n${IGNORE}`,
  },
  reset: {
    subject: "Svara password reset code",
    body: `Enter this code in Svara to choose a new password. It expires in 10 minutes. Your other computers will be signed out.\n\n${IGNORE} Your password stays the same.`,
  },
};

export async function sendCode(env, email, code, purpose = "signin") {
  const wording = WORDING[purpose] ?? WORDING.signin;
  const SUBJECT = wording.subject;
  const text = `${code}\n\n${wording.body}\n`;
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

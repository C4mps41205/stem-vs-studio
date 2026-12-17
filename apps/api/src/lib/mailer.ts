import nodemailer from "nodemailer";
import type { Transporter } from "nodemailer";
import { loadEnv } from "../config.js";

const env = loadEnv();

type MailPayload = {
  to: string;
  subject: string;
  text: string;
  html?: string;
};

function hasSmtpConfig(): boolean {
  return Boolean(env.SMTP_HOST && env.SMTP_PORT && env.SMTP_FROM);
}

let transporter: Transporter | null = null;

function getTransporter(): Transporter {
  if (transporter) return transporter;
  transporter = nodemailer.createTransport({
    host: env.SMTP_HOST,
    port: env.SMTP_PORT ?? 587,
    secure: env.SMTP_SECURE === "true",
    auth: env.SMTP_USER ? { user: env.SMTP_USER, pass: env.SMTP_PASS } : undefined
  });
  return transporter;
}

export async function sendMail(payload: MailPayload): Promise<void> {
  if (!hasSmtpConfig()) {
    // Development fallback: never log secrets/tokens in production logs.
    console.log(`[mail:fallback] to=${payload.to} subject="${payload.subject}"`);
    console.log(payload.text);
    return;
  }
  const tx = getTransporter();
  await tx.sendMail({
    from: env.SMTP_FROM,
    to: payload.to,
    subject: payload.subject,
    text: payload.text,
    html: payload.html
  });
}

export function buildVerificationEmail(params: { email: string; token: string }): MailPayload {
  const e = loadEnv();
  const verifyUrl = `${e.WEB_ORIGIN}/verify-email?token=${encodeURIComponent(params.token)}`;
  return {
    to: params.email,
    subject: "Verify your Stem VS Studio email",
    text: `Welcome to ${e.APP_NAME}.\n\nVerify your email:\n${verifyUrl}\n\nIf you did not create this account, ignore this message.`,
  };
}

export function buildPasswordResetEmail(params: { email: string; token: string }): MailPayload {
  const e = loadEnv();
  const resetUrl = `${e.WEB_ORIGIN}/reset-password?token=${encodeURIComponent(params.token)}`;
  return {
    to: params.email,
    subject: "Reset your Stem VS Studio password",
    text: `A password reset was requested for your ${e.APP_NAME} account.\n\nReset your password:\n${resetUrl}\n\nIf you did not request this, ignore this message.`,
  };
}

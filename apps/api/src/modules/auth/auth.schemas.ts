import { z } from "zod";

export const emailSchema = z.string().trim().toLowerCase().email().max(320);

export const passwordSchema = z
  .string()
  .min(10, "Password must be at least 10 characters long")
  .max(128, "Password must be at most 128 characters long")
  .regex(/[a-z]/, "Password must include a lowercase letter")
  .regex(/[A-Z]/, "Password must include an uppercase letter")
  .regex(/[0-9]/, "Password must include a number")
  .regex(/[^A-Za-z0-9]/, "Password must include a symbol");

export const registerSchema = z.object({
  email: emailSchema,
  password: passwordSchema,
});

export const loginSchema = z.object({
  email: emailSchema,
  password: z.string().min(1).max(128),
  totpCode: z.string().trim().optional(),
  recoveryCode: z.string().trim().optional(),
});

export const refreshSchema = z.object({
  refreshToken: z.string().min(20).optional(),
});

export const verifyEmailSchema = z.object({
  token: z.string().min(20),
});

export const forgotPasswordSchema = z.object({
  email: emailSchema,
});

export const resetPasswordSchema = z.object({
  token: z.string().min(20),
  newPassword: passwordSchema,
});

export const totpConfirmSchema = z.object({
  code: z
    .string()
    .trim()
    .regex(/^\d{6}$/, "TOTP code must be 6 digits"),
});

export const totpDisableSchema = z.object({
  code: z
    .string()
    .trim()
    .regex(/^\d{6}$/, "TOTP code must be 6 digits"),
});

export const deviceStartSchema = z.object({
  clientName: z.string().trim().min(1).max(80).optional(),
});

export const deviceApproveSchema = z.object({
  userCode: z.string().trim().min(4).max(16),
  decision: z.enum(["approve", "deny"]).default("approve"),
});

export const deviceTokenSchema = z.object({
  deviceCode: z.string().min(20),
});

export const appRefreshSchema = z.object({
  refreshToken: z.string().min(20),
});

export const deleteAccountSchema = z.object({
  email: emailSchema,
  password: z.string().min(1).max(128),
  totpCode: z.string().trim().optional(),
  recoveryCode: z.string().trim().optional(),
});

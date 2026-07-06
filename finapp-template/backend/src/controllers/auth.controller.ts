// src/controllers/auth.controller.ts
import { Request, Response } from 'express';
import bcrypt from 'bcryptjs';
import { z } from 'zod';
import { prisma } from '../lib/prisma';
import { signAccessToken, signRefreshToken, verifyRefreshToken } from '../lib/jwt';
import { AuthRequest } from '../types';

// ─── Schemi di validazione ────────────────────────────────────

const RegisterSchema = z.object({
  email:            z.string().email('Invalid email.'),
  username:         z.string().min(3).max(50),
  password:         z.string().min(8, 'Password must be at least 8 characters long.'),
  confirm_password: z.string(),
}).refine((d) => d.password === d.confirm_password, {
  message: 'Passwords do not match.',
  path:    ['confirm_password'],
});

const LoginSchema = z.object({
  email: z.string().trim().email(),
  password: z.string(),
});

const ChangePasswordSchema = z.object({
  old_password: z.string().min(1, 'Old password is required.'),
  new_password: z.string().min(8, 'New password must be at least 8 characters long.'),
  confirm_new_password: z.string(),
}).refine((d) => d.new_password === d.confirm_new_password, {
  message: 'New passwords do not match.',
  path: ['confirm_new_password'],
});


const REFRESH_COOKIE_PATH = '/api/auth/refresh';

function setRefreshCookie(res: Response, token: string) {
  const isProduction = process.env.NODE_ENV === 'production';
  res.cookie('refresh_token', token, {
    httpOnly: true,
    secure: isProduction,
    sameSite: isProduction ? 'strict' : 'lax',
    path: REFRESH_COOKIE_PATH,
    maxAge: 30 * 24 * 60 * 60 * 1000, // 30 days
  });
}

function clearRefreshCookies(res: Response) {
  res.clearCookie('refresh_token', { path: REFRESH_COOKIE_PATH });
  // Legacy cookie name for compatibility
  res.clearCookie('refreshToken', { path: REFRESH_COOKIE_PATH });
}

// ─── POST /api/auth/register ──────────────────────────────────

export async function register(req: Request, res: Response): Promise<void> {
  const parsed = RegisterSchema.safeParse(req.body);
  if (!parsed.success) {
    res.status(400).json({ error: 'VALIDATION_ERROR', message: parsed.error.errors[0].message });
    return;
  }

  const normalizedEmail = parsed.data.email.trim().toLowerCase();
  const { username } = parsed.data;
  const { password } = parsed.data;

  const [existingByEmail, existingByUsername] = await Promise.all([
    prisma.credenziali.findUnique({ where: { email: normalizedEmail } }),
    prisma.persona.findUnique({ where: { username } }),
  ]);

  if (existingByEmail) {
    res.status(409).json({ error: 'EMAIL_IN_USE', message: 'Email is already in use.' });
    return;
  }

  if (existingByUsername) {
    res.status(409).json({ error: 'USERNAME_IN_USE', message: 'Username is already in use.' });
    return;
  }

  const hashed = await bcrypt.hash(password, 12);

  try {
    const newCreds = await prisma.credenziali.create({
      data: {
        email: normalizedEmail,
        password: hashed,
        Persona: {
          create: {
            username,
          },
        },
      },
      include: {
        Persona: true,
      },
    });

    if (!newCreds.Persona) {
        throw new Error('Persona creation failed');
    }

    const payload = {
        sub: newCreds.id,
        username: newCreds.Persona.username,
    };

    const accessToken  = signAccessToken(payload);
    const refreshToken = signRefreshToken(payload);

    setRefreshCookie(res, refreshToken);

    res.status(201).json({
      message:      'Registration completed successfully.',
      access_token: accessToken,
      user: {
        id:       newCreds.Persona.id,
        username: newCreds.Persona.username,
        email:    newCreds.email,
      },
    });
  } catch (error: unknown) {
    console.error('Registration error:', error);
    res.status(500).json({
      error: 'REGISTER_FAILED',
      message: 'Unable to complete registration.',
    });
  }
}

// ─── POST /api/auth/login ─────────────────────────────────────

export async function login(req: Request, res: Response): Promise<void> {
  const parsed = LoginSchema.safeParse(req.body);
  if (!parsed.success) {
    res.status(400).json({ error: 'VALIDATION_ERROR', message: 'Invalid email or password.' });
    return;
  }

  const email = parsed.data.email.trim().toLowerCase();
  const { password } = parsed.data;

  const creds = await prisma.credenziali.findUnique({
    where: { email },
    include: { Persona: true },
  });

  const invalid = () =>
    res.status(401).json({ error: 'INVALID_CREDENTIALS', message: 'Invalid email or password.' });

  if (!creds || !creds.Persona) {
    invalid();
    return;
  }

  const match = await bcrypt.compare(password, creds.password);
  if (!match) {
    invalid();
    return;
  }

  const payload = {
    sub:      creds.id,
    username: creds.Persona.username,
  };

  const accessToken  = signAccessToken(payload);
  const refreshToken = signRefreshToken(payload);

  setRefreshCookie(res, refreshToken);

  res.json({
    access_token: accessToken,
    user: {
      id:       creds.Persona.id,
      username: creds.Persona.username,
      email:    creds.email,
    },
  });
}

// ─── POST /api/auth/refresh ───────────────────────────────────

export async function refresh(req: Request, res: Response): Promise<void> {
  const token = (req.cookies?.refresh_token ?? req.cookies?.refreshToken) as string | undefined;

  if (!token) {
    res.status(401).json({ error: 'NO_REFRESH_TOKEN', message: 'Missing refresh token.' });
    return;
  }

  try {
    const payload = verifyRefreshToken(token);

    const creds = await prisma.credenziali.findUnique({
      where: { id: payload.sub },
      include: { Persona: true },
    });

    if (!creds || !creds.Persona) {
      clearRefreshCookies(res);
      res.status(401).json({ error: 'UNAUTHORIZED', message: 'Invalid session.' });
      return;
    }

    const newPayload = { sub: creds.id, username: creds.Persona.username };
    const accessToken  = signAccessToken(newPayload);
    const refreshToken = signRefreshToken(newPayload);

    setRefreshCookie(res, refreshToken);
    res.json({ access_token: accessToken });
  } catch {
    clearRefreshCookies(res);
    res.status(401).json({ error: 'REFRESH_TOKEN_INVALID', message: 'Refresh token is invalid or expired.' });
  }
}

// ─── POST /api/auth/logout ────────────────────────────────────

export async function logout(_req: Request, res: Response): Promise<void> {
  clearRefreshCookies(res);
  res.json({ message: 'Logged out successfully.' });
}

// ─── GET /api/auth/me ─────────────────────────────────────────

export async function me(req: Request, res: Response): Promise<void> {
  const { sub } = (req as AuthRequest).user; // sub is credenzialiId

  const creds = await prisma.credenziali.findUnique({
    where: { id: sub },
    select: {
        email: true,
        Persona: {
            select: {
                id: true,
                username: true,
            }
        }
    },
  });

  if (!creds || !creds.Persona) {
    res.status(404).json({ error: 'NOT_FOUND', message: 'User not found.' });
    return;
  }

  res.json({
    id: creds.Persona.id,
    username: creds.Persona.username,
    email: creds.email,
  });
}

export async function changeMyPassword(req: Request, res: Response): Promise<void> {
  const parsed = ChangePasswordSchema.safeParse(req.body);

  if (!parsed.success) {
    res.status(400).json({
      error: 'VALIDATION_ERROR',
      message: parsed.error.errors[0]?.message ?? 'Invalid payload.',
    });
    return;
  }

  const { sub } = (req as AuthRequest).user; // sub is credenzialiId
  const { old_password, new_password } = parsed.data;

  if (old_password === new_password) {
    res.status(400).json({
      error: 'PASSWORD_UNCHANGED',
      message: 'New password must be different from the current password.',
    });
    return;
  }

  const creds = await prisma.credenziali.findUnique({
    where: { id: sub },
  });

  if (!creds) {
    res.status(404).json({
      error: 'USER_NOT_FOUND',
      message: 'User not found.',
    });
    return;
  }

  const matches = await bcrypt.compare(old_password, creds.password);
  if (!matches) {
    res.status(400).json({
      error: 'INVALID_OLD_PASSWORD',
      message: 'Current password is incorrect.',
    });
    return;
  }

  const hashed = await bcrypt.hash(new_password, 12);
  await prisma.credenziali.update({
    where: { id: sub },
    data: { password: hashed },
  });

  res.json({ message: 'Password updated successfully.' });
}

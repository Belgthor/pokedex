/**
 * Signing-secret validation.
 *
 * The token secrets used to fall back to publicly known strings when the environment variable was
 * missing, which meant a deployment with a forgotten `.env` signed tokens anyone could forge. The
 * fallbacks are gone: the server now refuses to start unless both secrets are present, long enough,
 * not placeholders, and different from each other.
 *
 * Resolved lazily (and cached) rather than at import time, so the server can report a single clear
 * startup error and so tests can set the variables before the first use.
 */
export interface JwtSecrets {
    /** Signs short-lived access tokens. */
    access: string;
    /** Signs refresh tokens, so it must never be interchangeable with the access secret. */
    refresh: string;
}

/** Below this, a secret is not worth calling secret. 32 chars ~ 128 bits of well-chosen randomness. */
const MIN_SECRET_LENGTH = 32;

/** Fragments left behind by templates and docs; a secret containing one was never replaced. */
const PLACEHOLDER_MARKERS = ['change_this', 'change-me', 'changeme', 'your_', 'replace-with', 'placeholder'];

let cached: JwtSecrets | null = null;

const readSecret = (name: 'JWT_SECRET' | 'REFRESH_TOKEN_SECRET'): string => {
    const value = process.env[name]?.trim();

    if (!value) {
        throw new Error(
            `${name} is not set. Copy backend/.env.example to backend/.env and fill it in before starting the server.`
        );
    }

    if (value.length < MIN_SECRET_LENGTH) {
        throw new Error(
            `${name} is too short (${value.length} characters). Use at least ${MIN_SECRET_LENGTH} random characters, e.g. openssl rand -hex 32.`
        );
    }

    const lower = value.toLowerCase();
    if (PLACEHOLDER_MARKERS.some(marker => lower.includes(marker))) {
        throw new Error(
            `${name} still looks like a placeholder. Generate a real secret with openssl rand -hex 32.`
        );
    }

    return value;
};

/** Returns the validated secrets, throwing with an actionable message if either is unusable. */
export function getJwtSecrets(): JwtSecrets {
    if (cached) return cached;

    const access = readSecret('JWT_SECRET');
    const refresh = readSecret('REFRESH_TOKEN_SECRET');

    if (access === refresh) {
        throw new Error(
            'JWT_SECRET and REFRESH_TOKEN_SECRET must be different, otherwise a refresh token is accepted as an access token.'
        );
    }

    cached = { access, refresh };
    return cached;
}

/**
 * Signing-secret validation.
 *
 * The secrets used to fall back to publicly known strings when the environment variable was
 * missing, so a deployment with a forgotten `.env` signed tokens anyone could forge. The server now
 * refuses to start unless both are present, long enough, not placeholders, and different.
 *
 * Validated on demand rather than at import time, so startup can report one clear error.
 */
const MIN_SECRET_LENGTH = 32;

/** Fragments left behind by templates and docs; a secret containing one was never replaced. */
const PLACEHOLDER_MARKERS = ['change_this', 'change-me', 'changeme', 'your_', 'replace-with', 'placeholder'];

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

/** Returns the validated secrets, throwing an actionable error if either is unusable. */
export function getJwtSecrets(): { access: string; refresh: string } {
    const access = readSecret('JWT_SECRET');
    const refresh = readSecret('REFRESH_TOKEN_SECRET');

    if (access === refresh) {
        throw new Error(
            'JWT_SECRET and REFRESH_TOKEN_SECRET must be different, otherwise a refresh token is accepted as an access token.'
        );
    }

    return { access, refresh };
}

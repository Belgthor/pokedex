import { Injectable, signal, computed, inject } from '@angular/core';
import { HttpClient } from '@angular/common/http';
import { Observable, tap, catchError, throwError, of, map, finalize, shareReplay } from 'rxjs';
import { Router } from '@angular/router';

export interface AuthResponse {
    token: string;
    refreshToken: string;
    trainer: {
        id: string;
        name: string;
        role: string;
        excludedTrainers: string[];
    };
}

@Injectable({
    providedIn: 'root'
})
export class AuthService {
    private http = inject(HttpClient);
    private router = inject(Router);
    private apiUrl = '/api/trainers';

    private _user = signal<AuthResponse['trainer'] | null>(this.getStoredUser());
    public user = this._user.asReadonly();
    public isAuthenticated = computed(() => !!this._user());

    private _excludedTrainers = signal<string[]>([]);
    public excludedTrainers = this._excludedTrainers.asReadonly();

    /** Shared in-flight refresh so concurrent 401s trigger a single refresh call. */
    private refreshInFlight$: Observable<string> | null = null;

    constructor() {
        // Initialize excludedTrainers from localStorage
        const stored = localStorage.getItem('per_device_excluded_trainers');
        if (stored) {
            this._excludedTrainers.set(JSON.parse(stored));
        } else {
            // Migration: if not in localStorage, try to get from user object
            const user = this._user();
            if (user?.excludedTrainers) {
                this._excludedTrainers.set([...user.excludedTrainers]);
                localStorage.setItem('per_device_excluded_trainers', JSON.stringify(user.excludedTrainers));
            }
        }

        // Automatically try to refresh the token on app load if we have one.
        // Defer this to avoid circular dependency in DI during construction.
        setTimeout(() => {
            if (localStorage.getItem('refresh_token')) {
                this.refreshToken().subscribe({ error: () => { /* handled inside refreshToken */ } });
            }
        });
    }

    /** Returns a stable device UUID, generating one if not yet present. */
    private getDeviceId(): string {
        const stored = localStorage.getItem('device_id');
        if (stored) return stored;
        const deviceId: string = (crypto as any).randomUUID?.() ?? this.generateUUID();
        localStorage.setItem('device_id', deviceId);
        return deviceId;
    }

    /** Fallback UUID generator for environments where crypto.randomUUID is unavailable. */
    private generateUUID(): string {
        return 'xxxxxxxx-xxxx-4xxx-yxxx-xxxxxxxxxxxx'.replace(/[xy]/g, c => {
            const r = Math.random() * 16 | 0;
            const v = c === 'x' ? r : (r & 0x3 | 0x8);
            return v.toString(16);
        });
    }

    private getStoredUser(): AuthResponse['trainer'] | null {
        const stored = localStorage.getItem('trainer_info');
        return stored ? JSON.parse(stored) : null;
    }

    login(credentials: any): Observable<AuthResponse> {
        return this.http.post<AuthResponse>(`${this.apiUrl}/login`, {
            ...credentials,
            deviceId: this.getDeviceId()
        }).pipe(
            tap(res => this.setSession(res))
        );
    }

    private setSession(authResult: AuthResponse) {
        localStorage.setItem('access_token', authResult.token);
        localStorage.setItem('refresh_token', authResult.refreshToken);
        localStorage.setItem('trainer_info', JSON.stringify(authResult.trainer));
        this._user.set(authResult.trainer);

        // If we don't have local exclusions yet, migrate from the freshly logged-in user
        if (!localStorage.getItem('per_device_excluded_trainers') && authResult.trainer.excludedTrainers) {
            this._excludedTrainers.set([...authResult.trainer.excludedTrainers]);
            localStorage.setItem('per_device_excluded_trainers', JSON.stringify(authResult.trainer.excludedTrainers));
        }
    }

    logout() {
        const refreshToken = localStorage.getItem('refresh_token');
        const deviceId = this.getDeviceId();
        if (refreshToken) {
            this.http.post(`${this.apiUrl}/logout`, { refreshToken, deviceId }).pipe(
                catchError(() => of(null))
            ).subscribe();
        }

        // Clear all session data except device_id (it must persist for re-login detection)
        localStorage.removeItem('access_token');
        localStorage.removeItem('refresh_token');
        localStorage.removeItem('trainer_info');
        // We keep 'per_device_excluded_trainers' as it's per device, not per session
        this._user.set(null);
        this.router.navigate(['/login']);
    }

    refreshToken(): Observable<any> {
        const refreshToken = localStorage.getItem('refresh_token');
        if (!refreshToken) return throwError(() => new Error('No refresh token'));

        return this.http.post<any>(`${this.apiUrl}/refresh`, {
            refreshToken,
            deviceId: this.getDeviceId()
        }).pipe(
            tap(res => {
                this.setSession(res);
            }),
            catchError(err => {
                // Only kill the session if the server explicitly says the token is invalid.
                // Network errors (status 0) or server errors (5xx) are transient — keep the
                // existing session so iOS PWA re-launches work without forcing a re-login.
                const status = err?.status;
                if (status === 401 || status === 403) {
                    this.logout();
                }
                return throwError(() => err);
            })
        );
    }

    /**
     * Refresh the access token, de-duplicating concurrent callers so only one
     * refresh request is in flight at a time. All callers receive the new token
     * (or the same error, which unblocks any requests waiting on the refresh).
     */
    getRefreshedToken(): Observable<string> {
        if (!this.refreshInFlight$) {
            this.refreshInFlight$ = this.refreshToken().pipe(
                map(res => res.token as string),
                finalize(() => { this.refreshInFlight$ = null; }),
                shareReplay(1)
            );
        }
        return this.refreshInFlight$;
    }

    changePassword(passwords: any): Observable<any> {
        return this.http.post<any>(`${this.apiUrl}/change-password`, passwords);
    }

    updateExcludedTrainers(names: string[]) {
        this._excludedTrainers.set([...names]);
        localStorage.setItem('per_device_excluded_trainers', JSON.stringify(names));
    }

    getToken(): string | null {
        return localStorage.getItem('access_token');
    }
}

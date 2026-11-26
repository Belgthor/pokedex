import { HttpInterceptorFn, HttpErrorResponse } from '@angular/common/http';
import { inject } from '@angular/core';
import { AuthService } from '../services/auth.service';
import { catchError, switchMap, throwError } from 'rxjs';

export const authInterceptor: HttpInterceptorFn = (req, next) => {
    const authService = inject(AuthService);

    // Login/refresh calls must not be authenticated or trigger a refresh themselves.
    const isAuthRequest = req.url.includes('/login') || req.url.includes('/refresh');
    const token = localStorage.getItem('access_token');

    const authReq = token && !isAuthRequest
        ? req.clone({ setHeaders: { Authorization: `Bearer ${token}` } })
        : req;

    return next(authReq).pipe(
        catchError((error: HttpErrorResponse) => {
            // Only a 401 on a non-auth request means our access token is stale.
            if (error.status !== 401 || isAuthRequest) {
                return throwError(() => error);
            }

            // getRefreshedToken() shares one refresh request across every queued
            // 401, and propagates its failure so waiting requests don't hang.
            return authService.getRefreshedToken().pipe(
                switchMap(newToken => next(req.clone({
                    setHeaders: { Authorization: `Bearer ${newToken}` }
                })))
            );
        })
    );
};

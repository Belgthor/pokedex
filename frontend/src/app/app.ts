import { Component, inject, signal } from '@angular/core';
import { RouterOutlet, RouterLink, RouterLinkActive, Router, NavigationEnd } from '@angular/router';
import { CommonModule } from '@angular/common';
import { AuthService } from './services/auth.service';
import { ToastService } from './services/toast.service';
import { ToastsContainer } from './components/toasts/toasts-container';
import { filter } from 'rxjs';

@Component({
  selector: 'app-root',
  standalone: true,
  imports: [RouterOutlet, RouterLink, RouterLinkActive, CommonModule, ToastsContainer],
  templateUrl: './app.html',
  styleUrl: './app.css',
})
export class App {
  authService = inject(AuthService);
  toastService = inject(ToastService);
  router = inject(Router);
  isMenuCollapsed = signal(true);

  constructor() {
    // Check for saved route on startup
    const lastRoute = localStorage.getItem('lastVisitedRoute');
    if (lastRoute && window.location.pathname === '/') {
      this.router.navigateByUrl(lastRoute);
    }

    // Save current route on navigation end
    this.router.events.pipe(
      filter(event => event instanceof NavigationEnd)
    ).subscribe((event: any) => {
      localStorage.setItem('lastVisitedRoute', event.urlAfterRedirects);
    });
  }
}

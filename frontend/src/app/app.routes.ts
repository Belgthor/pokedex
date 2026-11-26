import { Routes } from '@angular/router';
import { authGuard } from './guards/auth.guard';

export const routes: Routes = [
    { path: 'login', loadComponent: () => import('./components/login/login').then(m => m.LoginComponent) },
    { path: 'pokemon', loadComponent: () => import('./components/pokemon-list/pokemon-list').then(m => m.PokemonList) },
    { path: 'trainer', loadComponent: () => import('./components/trainer/trainer').then(m => m.TrainerComponent) },
    { path: 'trade', loadComponent: () => import('./components/trade/trade-component').then(m => m.TradeComponent) },
    { path: 'trash', loadComponent: () => import('./components/trash/trash').then(m => m.TrashComponent) },
    { path: 'settings', canActivate: [authGuard], loadComponent: () => import('./components/settings/settings.component').then(m => m.SettingsComponent) },
    { path: '', redirectTo: '/pokemon', pathMatch: 'full' },
    { path: '**', redirectTo: '/pokemon' }
];

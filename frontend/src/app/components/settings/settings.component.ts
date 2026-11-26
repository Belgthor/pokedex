import { Component, inject, signal, OnInit } from '@angular/core';
import { CommonModule } from '@angular/common';
import { FormsModule } from '@angular/forms';
import { AuthService } from '../../services/auth.service';
import { PokemonService, Trainer } from '../../services/pokemon.service';
import { ToastService } from '../../services/toast.service';
import { Router, RouterModule } from '@angular/router';
import { Location } from '@angular/common';

@Component({
    selector: 'app-settings',
    standalone: true,
    imports: [CommonModule, FormsModule, RouterModule],
    templateUrl: './settings.component.html',
    styles: [`
        .settings-container {
            max-width: 600px;
            margin: 2rem auto;
            padding: 2rem;
        }
        .trainer-item {
            transition: all 0.2s;
        }
        .trainer-item:hover {
            background-color: rgba(0,0,0,0.02);
        }
    `]
})
export class SettingsComponent implements OnInit {
    public authService = inject(AuthService);
    private pokemonService = inject(PokemonService);
    private toastService = inject(ToastService);
    private router = inject(Router);
    private location = inject(Location);

    oldPassword = signal('');
    newPassword = signal('');
    confirmPassword = signal('');
    isLoading = signal(false);
    isSettingsLoading = signal(false);

    allTrainers = signal<Trainer[]>([]);
    excludedTrainers = signal<string[]>([]);

    ngOnInit() {
        // Fetch all trainers to allow selection
        this.pokemonService.getTrainers().subscribe(data => {
            // Filter out current user from the list
            const currentTrainer = this.authService.user();
            this.allTrainers.set(data.filter(t => t.name !== currentTrainer?.name));
        });

        // Load current exclusions from per-device storage
        this.excludedTrainers.set([...this.authService.excludedTrainers()]);
    }

    changePassword() {
        if (!this.oldPassword() || !this.newPassword() || !this.confirmPassword()) {
            this.toastService.show('Error', 'Please fill in all fields', { classname: 'bg-danger text-light' });
            return;
        }

        if (this.newPassword() !== this.confirmPassword()) {
            this.toastService.show('Error', 'New passwords do not match', { classname: 'bg-danger text-light' });
            return;
        }

        if (this.newPassword().length < 6) {
            this.toastService.show('Error', 'New password must be at least 6 characters', { classname: 'bg-danger text-light' });
            return;
        }

        this.isLoading.set(true);
        this.authService.changePassword({
            oldPassword: this.oldPassword(),
            newPassword: this.newPassword()
        }).subscribe({
            next: () => {
                this.toastService.show('Success', 'Password changed successfully', { classname: 'bg-success text-light' });
                this.isLoading.set(false);
                this.oldPassword.set('');
                this.newPassword.set('');
                this.confirmPassword.set('');
            },
            error: (err) => {
                this.toastService.show('Error', err.error?.message || 'Failed to change password', { classname: 'bg-danger text-light' });
                this.isLoading.set(false);
            }
        });
    }

    toggleExclusion(trainerName: string) {
        this.excludedTrainers.update(current => {
            if (current.includes(trainerName)) {
                return current.filter(n => n !== trainerName);
            }
            return [...current, trainerName];
        });
    }

    isExcluded(trainerName: string): boolean {
        return this.excludedTrainers().includes(trainerName);
    }

    saveSettings() {
        this.isSettingsLoading.set(true);
        
        // Save to per-device storage
        this.authService.updateExcludedTrainers(this.excludedTrainers());
        
        this.toastService.show('Success', 'Settings updated successfully (Per Device)', { classname: 'bg-success text-light' });
        this.isSettingsLoading.set(false);
    }

    cancel() {
        this.location.back();
    }
}

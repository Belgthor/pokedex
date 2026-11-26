import { Component, inject, signal, computed, effect, Injector, HostListener, afterNextRender, OnInit } from '@angular/core';
import { CommonModule } from '@angular/common';
import { PokemonService, Trainer } from '../../services/pokemon.service';
import { AuthService } from '../../services/auth.service';
import { TrainerListComponent } from './trainer-list.component';
import { ActivatedRoute, Router } from '@angular/router';

interface TrainerSummary {
    _id: string;
    name: string;
    shinyCount: number;
    luckyCount: number;
    xxlCount: number;
    xxsCount: number;
    perfectCount: number;
    shadowCount: number;
    purifiedCount: number;
}

@Component({
    selector: 'app-trainer',
    standalone: true,
    imports: [CommonModule, TrainerListComponent],
    templateUrl: './trainer.html',
    styleUrl: './trainer.css'
})
export class TrainerComponent implements OnInit {
    private pokemonService = inject(PokemonService);
    private route = inject(ActivatedRoute);
    private router = inject(Router);
    authService = inject(AuthService);
    private _pokemon = this.pokemonService.pokemon;
    trainers = signal<Trainer[]>([]);
    selectedTrainer = signal<TrainerSummary | null>(null);
    selectedStat = signal<'lucky' | 'shiny' | 'xxl' | 'xxs' | 'perfect' | 'shadow' | 'purified' | 'hundo' | null>(null);
    initialFilter = signal<'all' | 'true' | 'false'>('all');

    @HostListener('window:scroll', [])
    onWindowScroll() {
        localStorage.setItem('trainer_scroll_y', window.scrollY.toString());
    }

    trainerSummaries = computed(() => {
        const pokemonList = this._pokemon();
        const trainerList = this.trainers();

        // Initialize summaries map for fast lookup
        const summaryMap = new Map<string, TrainerSummary & { seenShinyDex: Set<number> }>();
        trainerList.forEach(trainer => {
            summaryMap.set(trainer.name, {
                _id: trainer._id,
                name: trainer.name,
                shinyCount: 0,
                luckyCount: 0,
                xxlCount: 0,
                xxsCount: 0,
                perfectCount: 0,
                shadowCount: 0,
                purifiedCount: 0,
                seenShinyDex: new Set<number>()
            });
        });

        // Single pass over pokemon list
        pokemonList.forEach(p => {
            p.trainer?.forEach(tStatus => {
                const summary = summaryMap.get(tStatus.name);
                if (summary) {
                    if (tStatus.shiny && p.releaseShiny && p.shinyDex) {
                        if (!summary.seenShinyDex.has(p.dex)) {
                            summary.shinyCount++;
                            summary.seenShinyDex.add(p.dex);
                        }
                    }
                    if (tStatus.lucky && p.release && p.luckyDex) summary.luckyCount++;
                    if (tStatus.xxl && p.release && p.xxlDex) summary.xxlCount++;
                    if (tStatus.xxs && p.release && p.xxsDex) summary.xxsCount++;
                    if (tStatus.perfect && p.release && p.perfectDex) summary.perfectCount++;
                    // shadowDex only: no release requirement, matching the shadow list.
                    if (tStatus.shadow && p.shadowDex) summary.shadowCount++;
                    // purifiedDex only: no release requirement, matching the purified list.
                    if (tStatus.purified && p.purifiedDex) summary.purifiedCount++;
                }
            });
        });

        return Array.from(summaryMap.values());
    });

    filteredTrainerSummaries = computed(() => {
        const summaries = this.trainerSummaries();
        const excluded = this.authService.excludedTrainers();
        return summaries.filter(s => !excluded.includes(s.name));
    });

    selectTrainerStat(trainer: TrainerSummary, stat: 'lucky' | 'shiny' | 'xxl' | 'xxs' | 'perfect' | 'shadow' | 'purified' | 'hundo') {
        this.selectedTrainer.set(trainer);
        this.selectedStat.set(stat);
        
        // Update URL
        this.router.navigate([], {
            relativeTo: this.route,
            queryParams: { trainerId: trainer._id, stat: stat },
            queryParamsHandling: 'merge'
        });
    }

    onCloseDetail() {
        this.selectedTrainer.set(null);
        this.selectedStat.set(null);
        this.initialFilter.set('all');
        localStorage.removeItem('trainer_trainer_id');
        localStorage.removeItem('trainer_stat');
        
        // Clear query params
        this.router.navigate([], {
            relativeTo: this.route,
            queryParams: { trainerId: null, stat: null, filter: null },
            queryParamsHandling: 'merge'
        });
    }

    ngOnInit() {
        // Initial load
        this.pokemonService.getTrainers().subscribe(data => {
            this.trainers.set(data);

            // Handle Deep Linking from Query Params
            const trainerId = this.route.snapshot.queryParamMap.get('trainerId');
            const stat = this.route.snapshot.queryParamMap.get('stat');
            const filter = this.route.snapshot.queryParamMap.get('filter');

            if (trainerId && stat) {
                const summaries = this.trainerSummaries();
                const found = summaries.find(s => s._id === trainerId);
                if (found) {
                    this.selectedTrainer.set(found);
                    this.selectedStat.set(stat as any);
                    if (filter) this.initialFilter.set(filter as any);
                }
            } else {
                // Restore trainer after data is loaded (legacy behavior)
                const savedTrainerId = localStorage.getItem('trainer_trainer_id');
                if (savedTrainerId) {
                    const summaries = this.trainerSummaries();
                    const found = summaries.find(s => s._id === savedTrainerId);
                    if (found) this.selectedTrainer.set(found);
                }
            }
        });

        // Restore other state (legacy behavior)
        if (!this.selectedStat()) {
            const savedStat = localStorage.getItem('trainer_stat');
            if (savedStat) this.selectedStat.set(savedStat as any);
        }
    }

    constructor() {
        const injector = inject(Injector);

        // Save state on changes
        effect(() => {
            const trainer = this.selectedTrainer();
            if (trainer) {
                localStorage.setItem('trainer_trainer_id', trainer._id);
            }
        });

        effect(() => {
            const stat = this.selectedStat();
            if (stat) {
                localStorage.setItem('trainer_stat', stat);
            }
        });

        // Restore scroll position
        afterNextRender(() => {
            const scrollY = localStorage.getItem('trainer_scroll_y');
            if (scrollY) {
                window.scrollTo(0, parseInt(scrollY));
            }
        }, { injector });
    }
}

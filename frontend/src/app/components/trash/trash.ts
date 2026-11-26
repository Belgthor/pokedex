import { Component, inject, signal, computed, effect } from '@angular/core';
import { CommonModule } from '@angular/common';
import { PokemonService, Pokemon } from '../../services/pokemon.service';
import { ToastService } from '../../services/toast.service';
import { AuthService } from '../../services/auth.service';

@Component({
    selector: 'app-trash',
    standalone: true,
    imports: [CommonModule],
    templateUrl: './trash.html',
    styleUrl: '../trainer/trainer.css'
})
export class TrashComponent {
    private pokemonService = inject(PokemonService);
    private toastService = inject(ToastService);
    public authService = inject(AuthService);

    trainers = signal<any[]>([]);
    filteredTrainers = computed(() => {
        const excluded = this.authService.excludedTrainers();
        return this.trainers().filter(t => !excluded.includes(t.name));
    });
    selectedTrainers = signal<string[]>([]);
    selectedStat = signal<'shiny' | 'lucky' | 'xxl' | 'xxs' | 'perfect' | 'hundo'>('hundo');
    selectedGender = signal<'male' | 'female' | ''>('male');
    selectedRegion = signal<string>('all');

    // List of active exclusions (by default all are enabled/excluded with &!)
    enabledExclusions = signal<string[]>(['LEGENDARY', 'ULTRABEAST', 'DYNAMAX', 'GIGANTAMAX', 'XXL', 'XXS', 'SHINY', 'BACKGROUND']);

    // All pokemon from service
    private allPokemon = this.pokemonService.pokemon;

    constructor() {
        this.pokemonService.getTrainers().subscribe(data => {
            this.trainers.set(data);
        });

        // Restore state
        const savedTrainers = localStorage.getItem('trash_selected_trainers');
        if (savedTrainers) this.selectedTrainers.set(JSON.parse(savedTrainers));

        const savedStat = localStorage.getItem('trash_selected_stat');
        if (savedStat) this.selectedStat.set(savedStat as any);

        const savedGender = localStorage.getItem('trash_selected_gender');
        if (savedGender) this.selectedGender.set(savedGender as any);

        const savedRegion = localStorage.getItem('trash_selected_region');
        if (savedRegion) this.selectedRegion.set(savedRegion);

        const savedExclusions = localStorage.getItem('trash_enabled_exclusions');
        if (savedExclusions) this.enabledExclusions.set(JSON.parse(savedExclusions));

        // Save state on changes
        effect(() => {
            localStorage.setItem('trash_selected_trainers', JSON.stringify(this.selectedTrainers()));
            localStorage.setItem('trash_selected_stat', this.selectedStat());
            localStorage.setItem('trash_selected_gender', this.selectedGender());
            localStorage.setItem('trash_selected_region', this.selectedRegion());
            localStorage.setItem('trash_enabled_exclusions', JSON.stringify(this.enabledExclusions()));
        });

        // Reset region filter when not in hundo mode
        effect(() => {
            if (this.selectedStat() !== 'hundo' && this.selectedRegion() !== 'all') {
                this.selectedRegion.set('all');
            }
        });
    }

    toggleTrainer(name: string) {
        this.selectedTrainers.update(current => {
            if (current.includes(name)) {
                return current.filter(n => n !== name);
            }
            return [...current, name];
        });
    }

    toggleExclusion(tag: string) {
        this.enabledExclusions.update(current => {
            if (current.includes(tag)) {
                return current.filter(t => t !== tag);
            }
            return [...current, tag];
        });
    }


    commonPokemon = computed(() => {
        const selectedNames = this.selectedTrainers();
        const stat = this.selectedStat();
        const gender = this.selectedGender();
        const region = this.selectedRegion();
        const pokemonList = this.allPokemon();

        if (selectedNames.length < 1) return [];

        // Helper to check if a pokemon is "eligible" for the current stat/gender/region
        const isEligible = (p: Pokemon) => {
            if (stat === 'hundo') {
                if (!p.release || p.costume || p.shadow || p.mega || p.dmax || p.gmaxDex) return false;
                const isUnknown = !p.male && !p.female;
                if (gender === 'male') return !!(p.male || isUnknown);
                if (gender === 'female') return !!(p.female || isUnknown);
                return false;
            }
            const statMap: Record<string, boolean | undefined> = {
                shiny: p.shinyDex && p.releaseShiny,
                perfect: p.release && p.perfectDex,
                lucky: p.release && p.luckyDex,
                xxl: p.release && p.xxlDex,
                xxs: p.release && p.xxsDex
            };
            return !!statMap[stat];
        };

        const matchesRegion = (p: Pokemon) => {
            if (region === 'all') return true;
            const reg = p.region?.toLowerCase() || '';
            if (region === 'filtered') {
                return !['alola', 'galar', 'hisui', 'paldea'].includes(reg);
            }
            return reg === region.toLowerCase();
        };

        const isOwnedBy = (p: Pokemon, trainerName: string) => {
            const status = p.trainer?.find(t => t.name === trainerName);
            if (!status) return false;
            if (stat === 'hundo') {
                const isUnknown = !p.male && !p.female;
                if (gender === 'male') return p.male ? !!(status as any).maleHundo : (isUnknown ? !!(status as any).unknownHundo : false);
                if (gender === 'female') return p.female ? !!(status as any).femaleHundo : (isUnknown ? !!(status as any).unknownHundo : false);
                return false;
            }
            return !!(status as any)[stat];
        };

        const pool = pokemonList.filter(p => isEligible(p) && matchesRegion(p));

        const trainersTrash = selectedNames.map(name => {
            const missingDexes = new Set<number>();
            const ownedDexes = new Set<number>();

            pool.forEach(p => {
                if (isOwnedBy(p, name)) {
                    ownedDexes.add(p.dex);
                }
            });
            pool.forEach(p => {
                if (!isOwnedBy(p, name) && p.dexGroup) {
                    p.dexGroup.split(',').forEach(dg => {
                        const d = parseInt(dg.trim());
                        if (!isNaN(d)) missingDexes.add(d);
                    });
                }
            });

            return new Set([...ownedDexes].filter(dex => !missingDexes.has(dex)));
        });

        if (trainersTrash.length === 0) return [];

        // Intersection of all trainer trash Dexes
        const commonDexes = [...trainersTrash[0]].filter(dex =>
            trainersTrash.every(tSet => tSet.has(dex))
        );

        // Return unique by dex, sorted
        const results: Pokemon[] = [];
        const seen = new Set<number>();
        pool.forEach(p => {
            if (commonDexes.includes(p.dex) && !seen.has(p.dex)) {
                seen.add(p.dex);
                results.push(p);
            }
        });

        return results.sort((a, b) => a.dex - b.dex);
    });








    async copyCommon() {
        const common = this.commonPokemon();
        if (common.length === 0) return;

        // Get unique dex numbers
        const uniqueDex = [...new Set(common.map(p => p.dex))].sort((a, b) => a - b);
        let text = uniqueDex.join(',');

        // 1. Append Region Suffix
        const region = this.selectedRegion();
        if (region === 'filtered') {
            text += '&!ALOLA&!GALAR&!HISUI&!PALDEA';
        } else if (['alola', 'galar', 'hisui', 'paldea'].includes(region.toLowerCase())) {
            text += `&${region.toUpperCase()}`;
        }

        // 2. Append Gender Suffix (Hundo only)
        if (this.selectedStat() === 'hundo') {
            const gender = this.selectedGender();
            if (gender === 'male') text += '&!FEMALE';
            else if (gender === 'female') text += '&!MALE';
        }

        // 3. Append Stat Suffix
        const stat = this.selectedStat();
        if (stat === 'shiny') text += '&SHINY';
        else if (stat === 'xxl') text += '&XXL';
        else if (stat === 'xxs') text += '&XXS';

        // 4. Dynamic Exclusions (from dropdown)
        const activeExclusions = this.enabledExclusions();
        activeExclusions.forEach(tag => {
            // Skip the exclusion if we are currently filtering FOR that stat
            if (tag.toLowerCase() === stat.toLowerCase()) return;
            text += `&!${tag}`;
        });

        // 5. Mandatory Global Exclusions
        text += '&!4*&!COSTUME&!SHADOW';

        try {
            await this.copyToClipboard(text);
            this.toastService.show('Success', `Copied ${uniqueDex.length} unique Dex numbers with suffixes!`, { classname: 'bg-success text-light' });
        } catch (err: any) {
            console.error('Clipboard error:', err);
            this.toastService.show('Error', 'Could not copy to clipboard: ' + (err?.message || 'Unknown error'), { classname: 'bg-danger text-light' });
        }
    }

    trackByDex(index: number, item: Pokemon): number {
        return item.dex;
    }

    trackByTrainerName(index: number, item: any): string {
        return item.name;
    }

    private async copyToClipboard(text: string): Promise<void> {
        // Modern API
        if (navigator.clipboard && navigator.clipboard.writeText) {
            try {
                await navigator.clipboard.writeText(text);
                return;
            } catch (err) {
                console.warn('Modern clipboard API failed, falling back...', err);
            }
        }

        // Fallback for older browsers or restricted contexts (iOS Safari quirks)
        const textArea = document.createElement('textarea');
        textArea.value = text;

        // Ensure it's not visible but part of the DOM
        textArea.style.position = 'fixed';
        textArea.style.left = '-9999px';
        textArea.style.top = '0';
        textArea.style.opacity = '0';
        document.body.appendChild(textArea);

        textArea.focus();
        textArea.select();

        try {
            const successful = document.execCommand('copy');
            if (!successful) throw new Error('execCommand failed');
        } catch (err) {
            throw new Error('Fallback copy failed');
        } finally {
            document.body.removeChild(textArea);
        }
    }
}

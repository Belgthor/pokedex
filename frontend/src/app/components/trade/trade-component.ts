import { Component, inject, signal, computed, effect } from '@angular/core';
import { CommonModule } from '@angular/common';
import { FormsModule } from '@angular/forms';
import { PokemonService, Pokemon } from '../../services/pokemon.service';
import { ToastService } from '../../services/toast.service';
import { AuthService } from '../../services/auth.service';

@Component({
    selector: 'app-trade',
    standalone: true,
    imports: [CommonModule, FormsModule],
    templateUrl: './trade-component.html',
    styleUrl: '../trainer/trainer.css'
})
export class TradeComponent {
    private pokemonService = inject(PokemonService);
    private toastService = inject(ToastService);
    public authService = inject(AuthService);

    trainers = signal<any[]>([]);
    filteredTrainers = computed(() => {
        const excluded = this.authService.excludedTrainers();
        return this.trainers().filter(t => !excluded.includes(t.name));
    });
    selectedTrainer = signal<string>('');
    excludedTrainers = signal<string[]>([]);
    selectedStat = signal<'hundo' | 'shiny' | 'lucky' | 'xxl' | 'xxs' | 'perfect'>('hundo');
    selectedGender = signal<'male' | 'female'>('male');
    selectedRegion = signal<string>('all');
    enabledExclusions = signal<string[]>(['LEGENDARY', 'ULTRABEAST', 'DYNAMAX', 'GIGANTAMAX', 'XXL', 'XXS', 'SHINY', 'BACKGROUND']);

    // All pokemon from service
    private allPokemon = this.pokemonService.pokemon;

    constructor() {
        this.pokemonService.getTrainers().subscribe(data => {
            this.trainers.set(data);
        });

        // Restore state
        const savedTarget = localStorage.getItem('trade_selected_trainer');
        if (savedTarget) this.selectedTrainer.set(savedTarget);

        const savedExcluded = localStorage.getItem('trade_excluded_trainers');
        if (savedExcluded) this.excludedTrainers.set(JSON.parse(savedExcluded));

        const savedStat = localStorage.getItem('trade_selected_stat');
        if (savedStat) this.selectedStat.set(savedStat as any);

        const savedGender = localStorage.getItem('trade_selected_gender');
        if (savedGender) this.selectedGender.set(savedGender as any);

        const savedRegion = localStorage.getItem('trade_selected_region');
        if (savedRegion) this.selectedRegion.set(savedRegion);

        const savedExclusions = localStorage.getItem('trade_enabled_exclusions');
        if (savedExclusions) this.enabledExclusions.set(JSON.parse(savedExclusions));

        // Save state on changes
        effect(() => {
            localStorage.setItem('trade_selected_trainer', this.selectedTrainer());
            localStorage.setItem('trade_excluded_trainers', JSON.stringify(this.excludedTrainers()));
            localStorage.setItem('trade_selected_stat', this.selectedStat());
            localStorage.setItem('trade_selected_gender', this.selectedGender());
            localStorage.setItem('trade_selected_region', this.selectedRegion());
            localStorage.setItem('trade_enabled_exclusions', JSON.stringify(this.enabledExclusions()));
        });
    }

    setTargetTrainer(name: string) {
        this.selectedTrainer.set(name);
        if (name) {
            // Remove from excluded if it was there
            this.excludedTrainers.update(ex => ex.filter(n => n !== name));
        }
    }

    toggleExcludedTrainer(name: string) {
        if (this.selectedTrainer() === name) return;

        this.excludedTrainers.update(current => {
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
        const targetName = this.selectedTrainer();
        const excludedNames = this.excludedTrainers();
        const stat = this.selectedStat();
        const gender = this.selectedGender();
        const region = this.selectedRegion();
        const pokemonList = this.allPokemon();

        if (!targetName) return [];

        // 1. Define Eligibility & Ownership
        const isEligible = (p: Pokemon) => {
            if (stat === 'hundo') {
                if (!p.release || p.costume || p.shadow || p.mega || p.dmax || p.gmaxDex) return false;
                const isUnknown = !p.male && !p.female;
                if (gender === 'male') return !!(p.male || isUnknown);
                if (gender === 'female') return !!(p.female || isUnknown);
                return false;
            }
            if (stat === 'shiny') return !!(p.shinyDex && p.releaseShiny);
            if (stat === 'perfect') return !!(p.release && p.perfectDex);
            if (stat === 'lucky') return !!(p.release && p.luckyDex);
            if (stat === 'xxl') return !!(p.release && p.xxlDex);
            if (stat === 'xxs') return !!(p.release && p.xxsDex);
            return false;
        };

        const matchesRegion = (p: Pokemon) => {
            if (region === 'all') return true;
            const reg = p.region?.toLowerCase() || '';
            if (region === 'filtered') {
                const excludedRegions = ['alola', 'galar', 'hisui', 'paldea'];
                return !excludedRegions.includes(reg);
            }
            return reg === region.toLowerCase();
        };

        const pool = pokemonList.filter(p => isEligible(p) && matchesRegion(p));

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

        // 2. Map all forms per species (Dex) in the pool
        const poolFormsPerDex = new Map<number, Set<string>>();
        pool.forEach(p => {
            if (!poolFormsPerDex.has(p.dex)) poolFormsPerDex.set(p.dex, new Set());
            poolFormsPerDex.get(p.dex)!.add(p._id!);
        });
        const poolById = new Map(pool.map(p => [p._id!, p] as const));

        /**
         * What one trainer still needs.
         * `missingFormsPerDex` keeps the individual forms they are short of, because a dex can
         * hold several (Kanto and Alolan Raichu) and they may be missing only some of them.
         */
        const getTrainerData = (name: string) => {
            const missingDexes = new Set<number>();
            const missingFormsPerDex = new Map<number, Pokemon[]>();

            poolFormsPerDex.forEach((formIds, dex) => {
                const missingForms = Array.from(formIds)
                    .map(id => poolById.get(id))
                    .filter((p): p is Pokemon => !!p && !isOwnedBy(p, name));

                if (missingForms.length > 0) {
                    missingDexes.add(dex);
                    missingFormsPerDex.set(dex, missingForms);
                }
            });

            // Wanted = every missing dex, plus the dexGroups of the forms they are missing.
            // Only missing forms may expand: an owned form's group (Kanto Raichu, "25,26") would
            // otherwise pull in dexes the trainer already has, so a missing Alolan Raichu used
            // to surface Pikachu.
            const wantSet = new Set<number>(missingDexes);
            missingFormsPerDex.forEach(forms => {
                forms.forEach(p => {
                    if (!p.dexGroup) return;
                    p.dexGroup.split(',').forEach(g => {
                        const d = parseInt(g.trim());
                        if (!isNaN(d)) wantSet.add(d);
                    });
                });
            });

            return { missingDexes, missingFormsPerDex, wantSet };
        };

        const targetData = getTrainerData(targetName);
        const excludedData = excludedNames.map(name => ({ name, ...getTrainerData(name) }));

        // 3. Filter Trade Pool
        const tradeMatches = Array.from(poolFormsPerDex.keys()).filter(dex => {
            // Target MUST want it
            if (!targetData.wantSet.has(dex)) return false;

            // NO excluded trainer MUST want it (competition)
            if (excludedData.some(ed => ed.wantSet.has(dex))) return false;

            return true;
        });

        // 4. Transform back to unique Pokemon objects for display
        // Prefer the form the target is missing: another form of the same dex (Kanto Raichu for
        // a missing Alolan Raichu) may be one they already own. Dexes that are only wanted
        // through a dexGroup have no missing form, so they fall back to the pool's own order.
        return tradeMatches.map(dex => {
            return targetData.missingFormsPerDex.get(dex)?.[0] ?? pool.find(p => p.dex === dex)!;
        }).sort((a, b) => a.dex - b.dex);
    });

    async copyCommon() {
        const common = this.commonPokemon();
        if (common.length === 0) return;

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
        const stat = this.selectedStat();
        if (stat === 'hundo') {
            const gender = this.selectedGender();
            if (gender === 'male') text += '&!FEMALE';
            else if (gender === 'female') text += '&!MALE';
        }

        // 3. Append Stat Suffix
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
        text += '&!TRADED&!4*&!COSTUME&!SHADOW';

        try {
            await this.copyToClipboard(text);
            this.toastService.show('Success', `Copied ${uniqueDex.length} unique Dex numbers!`, { classname: 'bg-success text-light' });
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
        if (navigator.clipboard && navigator.clipboard.writeText) {
            try {
                await navigator.clipboard.writeText(text);
                return;
            } catch (err) {
                console.warn('Modern clipboard API failed, falling back...', err);
            }
        }

        const textArea = document.createElement('textarea');
        textArea.value = text;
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

import { Component, inject, signal, computed, effect, Injector, input, output, OnInit, AfterViewInit, OnDestroy, ElementRef } from '@angular/core';
import { CommonModule } from '@angular/common';
import { FormsModule } from '@angular/forms';
import { NgbAccordionModule, NgbAccordionDirective } from '@ng-bootstrap/ng-bootstrap';
import { PokemonService, Pokemon } from '../../services/pokemon.service';
import { ToastService } from '../../services/toast.service';
import { AuthService } from '../../services/auth.service';
import { ActivatedRoute, Router } from '@angular/router';
import * as QRCode from 'qrcode';

interface GroupedPokemon {
    dex: number;
    name: string;
    region: string;
    dexGroup: string;
    representative: Pokemon;
    variants: Pokemon[];
    collectedCount?: number;
}

@Component({
    selector: 'app-trainer-list',
    standalone: true,
    imports: [CommonModule, NgbAccordionModule, FormsModule],
    templateUrl: './trainer-list.component.html',
    styleUrl: './trainer.css'
})
export class TrainerListComponent implements OnInit, AfterViewInit, OnDestroy {
    public pokemonService = inject(PokemonService);
    public authService = inject(AuthService);
    private route = inject(ActivatedRoute);
    private router = inject(Router);
    private _pokemon = this.pokemonService.pokemon;

    trainer = input.required<any>();
    stat = input.required<'lucky' | 'shiny' | 'xxl' | 'xxs' | 'perfect' | 'shadow' | 'purified' | 'hundo'>();
    initialFilter = input<'all' | 'true' | 'false'>('all');
    close = output<void>();
    
    modalFilter = signal<'all' | 'true' | 'false'>('all');
    searchQuery = signal<string>('');
    allExpanded = signal<boolean>(false);
    selectedDex = signal<number | null>(null);
    public groupedBackendData = signal<GroupedPokemon[]>([]);

    qrCodeDataUrl = signal<string | null>(null);
    showQrOverlay = signal<boolean>(false);

    private host = inject<ElementRef<HTMLElement>>(ElementRef);
    private stickyBarObserver?: ResizeObserver;

    ngOnInit() {
        if (this.initialFilter()) {
            this.modalFilter.set(this.initialFilter());
        }
    }

    /**
     * The search/filter bar above the accordion is itself sticky, so the region headers have to
     * pin directly below it. Its height varies with viewport width and text wrapping, so measure
     * it instead of relying on a hardcoded offset, and push it to the stylesheet as a CSS variable.
     */
    ngAfterViewInit() {
        const bar = this.host.nativeElement.querySelector<HTMLElement>('.sticky-top-2');
        this.syncStickyOffset(bar);

        if (bar && typeof ResizeObserver !== 'undefined') {
            this.stickyBarObserver = new ResizeObserver(() => this.syncStickyOffset(bar));
            this.stickyBarObserver.observe(bar);
        }
    }

    ngOnDestroy() {
        this.stickyBarObserver?.disconnect();
    }

    private syncStickyOffset(bar: HTMLElement | null) {
        if (!bar) return;
        const stickyTop = parseFloat(getComputedStyle(bar).top) || 0;
        const offset = Math.round(stickyTop + bar.offsetHeight);
        this.host.nativeElement.style.setProperty('--accordion-sticky-top', `${offset}px`);
    }

    constructor() {
        const injector = inject(Injector);

        // Restore search and filter state
        const savedFilter = localStorage.getItem('trainer_filter');
        if (savedFilter && !this.route.snapshot.queryParamMap.has('filter')) {
            this.modalFilter.set(savedFilter as any);
        }

        const savedSearch = localStorage.getItem('trainer_search');
        if (savedSearch) this.searchQuery.set(savedSearch);

        const savedExpanded = localStorage.getItem('trainer_all_expanded');
        if (savedExpanded) this.allExpanded.set(savedExpanded === 'true');

        // Fetch data when stat changes
        effect(() => {
            const currentStat = this.stat();
            if (currentStat) {
                this.pokemonService.getGroupedPokemon({ stat: currentStat }).subscribe(data => {
                    this.groupedBackendData.set(data);
                });
            }
        }, { injector });

        // Save state on changes and update URL
        effect(() => {
            const filter = this.modalFilter();
            localStorage.setItem('trainer_filter', filter);
            
            // Update URL query params
            this.router.navigate([], {
                relativeTo: this.route,
                queryParams: { filter: filter === 'all' ? null : filter },
                queryParamsHandling: 'merge'
            });
        });

        effect(() => {
            localStorage.setItem('trainer_search', this.searchQuery());
            localStorage.setItem('trainer_all_expanded', this.allExpanded().toString());
        });
    }

    async generateQRCode() {
        try {
            // Construct the sharing URL
            let urlString = window.location.href;
            
            // For testing: replace localhost/127.0.0.1 with the local IP so mobile devices can scan it
            if (urlString.includes('localhost:4200')) {
                urlString = urlString.replace('localhost:4200', '192.168.8.172:4200');
            } else if (urlString.includes('127.0.0.1:4200')) {
                urlString = urlString.replace('127.0.0.1:4200', '192.168.8.172:4200');
            }

            const url = new URL(urlString);
            url.searchParams.set('trainerId', this.trainer()._id);
            url.searchParams.set('stat', this.stat());
            if (this.modalFilter() !== 'all') {
                url.searchParams.set('filter', this.modalFilter());
            } else {
                url.searchParams.delete('filter');
            }

            const dataUrl = await QRCode.toDataURL(url.toString(), {
                width: 300,
                margin: 2,
                color: {
                    dark: '#0dcaf0', // info color
                    light: '#ffffff'
                }
            });
            this.qrCodeDataUrl.set(dataUrl);
            this.showQrOverlay.set(true);
        } catch (err) {
            console.error('QR Code generation failed', err);
            this.toastService.show('Error', 'Failed to generate QR Code', { classname: 'bg-danger text-light' });
        }
    }
    dexGroups = computed(() => {
        const grouped = this.groupedBackendData();
        const allPokemon = this.pokemonService.pokemon();
        const trainer = this.trainer();
        const stat = this.stat();
        const filter = this.modalFilter();

        if (!trainer || !stat || grouped.length === 0) return [];

        const query = this.searchQuery().toLowerCase().trim();

        return grouped.map((group: any) => {
            // Use latest data from the pokemon signal for each variant if available
            const variants = (group.variants as Pokemon[]).map(v =>
                allPokemon.find(p => p._id === v._id) || v
            );
            const representative = allPokemon.find(p => p._id === group.representative?._id) || group.representative;
            const collectedCount = variants.filter((v: Pokemon) => this.hasStat(v, trainer.name, stat)).length;

            return {
                ...group,
                variants,
                representative,
                collectedCount
            };
        }).filter((group: any) => {
            // Search filter
            if (query) {
                const matchesName = group.name.toLowerCase().includes(query);
                const matchesDex = group.dex.toString().includes(query);
                const matchesCandy = (group.representative.candy || '').toLowerCase().includes(query);
                if (!matchesName && !matchesDex && !matchesCandy) return false;
            }

            // Stat filter
            if (filter === 'all') return true;
            if (stat === 'hundo') {
                if (filter === 'true') return group.collectedCount === group.variants.length;
                return group.collectedCount < group.variants.length;
            }
            if (filter === 'true') return group.collectedCount > 0;
            // Missing = at least one variant is missing
            return group.collectedCount < group.variants.length;
        });
    });

    regionGroups = computed(() => {
        const groups = this.dexGroups();
        const regions = ['KANTO', 'JOHTO', 'HOENN', 'SINNOH', 'UNOVA', 'KALOS', 'ALOLA', 'GALAR', 'HISUI', 'PALDEA', 'UNIDENTIFIED'];

        const regionResults: { region: string, groups: any[], total: number, owned: number, missing: number }[] = [];

        regions.forEach(region => {
            const matches = groups.filter((g: any) => g.region === region);
            if (matches.length > 0) {
                // Total = number of species (groups)
                const total = matches.length;
                // Owned = number of species with at least one variant collected
                const owned = matches.filter(g => (g.collectedCount || 0) > 0).length;
                // Missing = number of species with at least one variant missing
                const missing = matches.filter(g => (g.collectedCount || 0) < g.variants.length).length;
                regionResults.push({ region, groups: matches, total, owned, missing });
            }
        });

        const otherMatches = groups.filter((g: any) => !regions.includes(g.region));
        if (otherMatches.length > 0) {
            const total = otherMatches.length;
            const owned = otherMatches.filter(g => (g.collectedCount || 0) > 0).length;
            const missing = otherMatches.filter(g => (g.collectedCount || 0) < g.variants.length).length;
            regionResults.push({ region: 'OTHER', groups: otherMatches, total, owned, missing });
        }

        return regionResults;
    });

    dexVariants = computed(() => {
        const dex = this.selectedDex();
        const groups = this.dexGroups();
        if (dex === null) return [];
        const group = groups.find((g: any) => g.dex === dex);
        return group ? group.variants : [];
    });

    trackByRegion(index: number, item: any) {
        return item.region;
    }

    trackByDex(index: number, item: any) {
        return item.dex;
    }

    trackByPokemonId(index: number, item: Pokemon) {
        return item._id;
    }

    isHundoCandidate(p: Pokemon): boolean {
        return p.release === true &&
            (p.shadow === false || p.shadow === null || p.shadow === undefined) &&
            (p.mega === false || p.mega === null || p.mega === undefined) &&
            (p.gmaxDex === false || p.gmaxDex === null || p.gmaxDex === undefined) &&
            (p.costume === "" || p.costume === null || p.costume === undefined) &&
            !(p.dmax === true && p.mainDex === false);
    }

    hasStat(pokemon: Pokemon, trainerName: string, stat: string): boolean {
        const status = pokemon.trainer?.find(t => t.name.toLowerCase() === trainerName.toLowerCase());
        if (!status) return false;

        if (stat === 'hundo') {
            const needsMale = !!pokemon.male;
            const needsFemale = !!pokemon.female;
            const needsUnknown = !pokemon.male && !pokemon.female;

            if (needsMale && !status.maleHundo) return false;
            if (needsFemale && !status.femaleHundo) return false;
            if (needsUnknown && !status.unknownHundo) return false;

            return true;
        }

        return !!(status as any)[stat];
    }

    getTrainerHundoStatus(p: Pokemon, field: 'maleHundo' | 'femaleHundo' | 'unknownHundo'): string {
        const status = p.trainer?.find(t => t.name.toLowerCase() === this.trainer().name.toLowerCase());
        if (!status) return 'btn-danger';
        return (status as any)[field] ? 'btn-success' : 'btn-danger';
    }

    toggleTrainerHundo(p: Pokemon, field: 'maleHundo' | 'femaleHundo' | 'unknownHundo') {
        const trainerName = this.trainer().name;
        if (!this.canEdit(trainerName) || !p._id) return;

        const trainers = [...(p.trainer || [])];
        const index = trainers.findIndex(t => t.name.toLowerCase() === trainerName.toLowerCase());

        if (index !== -1) {
            trainers[index] = { ...trainers[index], [field]: !(trainers[index] as any)[field] };
        } else {
            trainers.push({ name: trainerName, [field]: true } as any);
        }

        this.pokemonService.update(p._id, { ...p, trainer: trainers }).subscribe({
            next: () => {
                this.toastService.show('Success', `Updated Hundo status for ${p.name}`, { classname: 'bg-success text-light' });
            },
            error: (err) => {
                this.toastService.show('Error', `Failed to update Hundo status: ${err.message}`, { classname: 'bg-danger text-light' });
            }
        });
    }

    private toastService = inject(ToastService);

    async copyToClipboard(text: string): Promise<void> {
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

    copyMissing() {
        const trainer = this.trainer();
        const stat = this.stat();
        if (!trainer || !stat) return;

        const missingPokemon = this._pokemon().filter(p => {
            if (stat === 'hundo') {
                return this.isHundoCandidate(p) && !this.hasStat(p, trainer.name, stat);
            }
            // Shadow and purified are tracked by their dex flag alone, like their counts in the trainer list.
            const isTarget = (stat === 'shiny') ? (p.releaseShiny && p.shinyDex)
                : (stat === 'shadow') ? (p.shadowDex === true)
                    : (stat === 'purified') ? (p.purifiedDex === true)
                    : (p.release && (p as any)[stat + 'Dex']);
            return isTarget && !this.hasStat(p, trainer.name, stat);
        });

        // Unpack comma-separated dexGroups, remove all whitespace, filter out empties, and get unique values
        const uniqueDexGroups = [...new Set(
            missingPokemon
                .flatMap(p => (p.dexGroup || '').split(','))
                .map(dg => dg.replace(/\s+/g, ''))
                .filter(dg => !!dg)
        )];

        if (uniqueDexGroups.length > 0) {
            let copyString = uniqueDexGroups.join(',');

            // Append filters
            copyString += '&!traded&!4*';
            if (stat === 'shiny') copyString += '&shiny';
            else if (stat === 'xxl') copyString += '&xxl';
            else if (stat === 'xxs') copyString += '&xxs';

            this.copyToClipboard(copyString).then(() => {
                this.toastService.show('Success', 'Copied ' + uniqueDexGroups.length + ' unique DexGroups to clipboard!', { classname: 'bg-success text-light' });
            }).catch((err: any) => {
                console.error('Clipboard error:', err);
                this.toastService.show('Error', 'Could not copy to clipboard: ' + (err?.message || 'Unknown error'), { classname: 'bg-danger text-light' });
            });
        } else {
            this.toastService.show('Info', 'No missing DexGroups found.', { classname: 'bg-info text-light' });
        }
    }

    onClose() {
        this.close.emit();
    }

    /**
     * Drives the accordion through its own API rather than only flipping `allExpanded`. The
     * `[collapsed]` binding is a plain input, so Angular skips it when the value is unchanged —
     * leaving items the user opened by hand untouched when pressing Close All a second time.
     */
    expandAllRegions(accordion: NgbAccordionDirective) {
        accordion.expandAll();
        this.allExpanded.set(true);
    }

    collapseAllRegions(accordion: NgbAccordionDirective) {
        accordion.collapseAll();
        this.collapseAndClear();
    }

    collapseAndClear() {
        this.allExpanded.set(false);
        this.searchQuery.set('');
    }

    canEdit(trainerName?: string): boolean {
        const user = this.authService.user();
        if (!user) {
            this.toastService.show('Unauthorized', 'Please login to perform this action', { classname: 'bg-danger text-light' });
            return false;
        }

        const hasProperRole = user.role === 'admin' || user.role === 'moderator';
        const isOwner = trainerName && user.name.toLowerCase() === trainerName.toLowerCase();

        if (!hasProperRole && !isOwner) {
            this.toastService.show('Permission Denied', 'You do not have the proper role to change this data for ' + trainerName, { classname: 'bg-danger text-light' });
            return false;
        }

        return true;
    }

    toggleTrainerStat(pokemon: Pokemon) {
        const trainerName = this.trainer().name;

        if (!this.canEdit(trainerName) || !pokemon._id) return;

        const stat = this.stat();
        const trainers = [...(pokemon.trainer || [])];
        const index = trainers.findIndex(t => t.name.toLowerCase() === trainerName.toLowerCase());

        let targetField = stat as string;
        if (stat === 'hundo') {
            if (pokemon.male && !pokemon.female) targetField = 'maleHundo';
            else if (pokemon.female && !pokemon.male) targetField = 'femaleHundo';
            else if (!pokemon.male && !pokemon.female) targetField = 'unknownHundo';
            else targetField = 'unknownHundo'; // Fallback
        }

        if (index !== -1) {
            trainers[index] = { ...trainers[index], [targetField]: !(trainers[index] as any)[targetField] };
        } else {
            trainers.push({ name: trainerName, [targetField]: true } as any);
        }

        this.pokemonService.update(pokemon._id, { ...pokemon, trainer: trainers }).subscribe({
            next: () => {
                this.toastService.show('Success', `Updated ${stat} status for ${pokemon.name}`, { classname: 'bg-success text-light' });
            },
            error: (err) => {
                this.toastService.show('Error', `Failed to update ${stat} status: ${err.message}`, { classname: 'bg-danger text-light' });
            }
        });
    }
}

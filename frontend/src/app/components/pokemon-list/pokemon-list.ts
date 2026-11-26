import { Component, inject, signal, computed, effect } from '@angular/core';
import { CommonModule } from '@angular/common';
import { FormsModule } from '@angular/forms';
import { PokemonService, Pokemon, Trainer, TrainerStatus } from '../../services/pokemon.service';
import { AuthService } from '../../services/auth.service';
import { ToastService } from '../../services/toast.service';

/** Only one filter mode can be active at a time. */
export type PokemonFilterMode =
  | 'shiny' | 'lucky' | 'main' | 'xxl' | 'xxs' | 'shadow' | 'purified' | 'perfect' | 'hundo' | 'costume';

/** Sort order offered by the modes that display a release date (Hundo, Shiny, Perfect, Costume, Shadow, Purified). */
export type ListSortBy = 'number' | 'releaseDate';

/** Modes that offer the dex/date sort row. */
const SORTABLE_MODES: PokemonFilterMode[] = ['shiny', 'perfect', 'hundo', 'shadow', 'purified', 'costume'];

/**
 * Purified mode is temporarily hidden from the mode bar. The mode itself stays wired up
 * (filter, sort order, storage keys); flip this back to true to show the button again.
 */
const PURIFIED_MODE_VISIBLE = false;

/** Each sortable mode remembers its own sort order. */
const SORT_STORAGE_KEYS = {
  shiny: 'pokemon_list_shiny_sort',
  perfect: 'pokemon_list_perfect_sort',
  hundo: 'pokemon_list_hundo_sort',
  costume: 'pokemon_list_costume_sort',
  shadow: 'pokemon_list_shadow_sort',
  purified: 'pokemon_list_purified_sort',
} as const;
/** Key used while Costume and Shadow briefly shared one sort order; read once, then dropped. */
const SHARED_SORT_STORAGE_KEY = 'pokemon_list_sort';

/** localStorage key per filter mode (kept stable for backward compatibility). */
const MODE_STORAGE_KEYS: Record<PokemonFilterMode, string> = {
  shiny: 'pokemon_list_shiny',
  lucky: 'pokemon_list_lucky',
  main: 'pokemon_list_main',
  xxl: 'pokemon_list_xxl',
  xxs: 'pokemon_list_xxs',
  shadow: 'pokemon_list_shadow',
  purified: 'pokemon_list_purified',
  perfect: 'pokemon_list_perfect',
  hundo: 'pokemon_list_hundo',
  costume: 'pokemon_list_costume',
};

@Component({
  selector: 'app-pokemon-list',
  standalone: true,
  imports: [CommonModule, FormsModule],
  templateUrl: './pokemon-list.html',
  styleUrl: './pokemon-list.css'
})
export class PokemonList {
  private pokemonService = inject(PokemonService);
  authService = inject(AuthService);
  private toastService = inject(ToastService);
  private _pokemon = this.pokemonService.pokemon;
  trainers = signal<Trainer[]>([]);

  // Filtered trainers based on per-device exclusion settings
  filteredTrainers = computed(() => {
    const excluded = this.authService.excludedTrainers();
    return this.trainers().filter(t => !excluded.includes(t.name));
  });

  // Single source of truth for the exclusive filter modes.
  private activeMode = signal<PokemonFilterMode | null>(null);

  shinyMode = computed(() => this.activeMode() === 'shiny');
  luckyMode = computed(() => this.activeMode() === 'lucky');
  mainMode = computed(() => this.activeMode() === 'main');
  xxlMode = computed(() => this.activeMode() === 'xxl');
  xxsMode = computed(() => this.activeMode() === 'xxs');
  shadowMode = computed(() => this.activeMode() === 'shadow');
  purifiedMode = computed(() => this.activeMode() === 'purified');
  perfectMode = computed(() => this.activeMode() === 'perfect');
  hundoMode = computed(() => this.activeMode() === 'hundo');
  costumeMode = computed(() => this.activeMode() === 'costume');

  /** Drives the mode-bar button; see PURIFIED_MODE_VISIBLE. */
  readonly purifiedModeVisible = PURIFIED_MODE_VISIBLE;

  // Every sortable mode defaults to Pokédex order.
  shinySortBy = signal<ListSortBy>('number');
  perfectSortBy = signal<ListSortBy>('number');
  hundoSortBy = signal<ListSortBy>('number');
  costumeSortBy = signal<ListSortBy>('number');
  shadowSortBy = signal<ListSortBy>('number');
  purifiedSortBy = signal<ListSortBy>('number');
  searchQuery = signal<string>('');

  newPokemon: Pokemon = { dex: 0, name: '', candy: '', region: 'KANTO' };
  regions = ['KANTO', 'JOHTO', 'HOENN', 'SINNOH', 'UNOVA', 'KALOS', 'ALOLA', 'GALAR', 'HISUI', 'PALDEA', 'UNIDENTIFIED'];
  defaultImage = 'assets/default.png';

  constructor() {
    this.pokemonService.getTrainers().subscribe(data => {
      this.trainers.set(data);
    });

    // Restore state
    const savedSearch = localStorage.getItem('pokemon_list_search');
    if (savedSearch) this.searchQuery.set(savedSearch);

    // Falls back to the once-shared value so an existing choice carries into both modes.
    const sharedSort = this.parseSortBy(localStorage.getItem(SHARED_SORT_STORAGE_KEY));
    const savedShinySort = this.parseSortBy(localStorage.getItem(SORT_STORAGE_KEYS.shiny));
    const savedPerfectSort = this.parseSortBy(localStorage.getItem(SORT_STORAGE_KEYS.perfect));
    const savedHundoSort = this.parseSortBy(localStorage.getItem(SORT_STORAGE_KEYS.hundo));
    const savedCostumeSort = this.parseSortBy(localStorage.getItem(SORT_STORAGE_KEYS.costume));
    const savedShadowSort = this.parseSortBy(localStorage.getItem(SORT_STORAGE_KEYS.shadow));
    const savedPurifiedSort = this.parseSortBy(localStorage.getItem(SORT_STORAGE_KEYS.purified));
    this.shinySortBy.set(savedShinySort ?? 'number');
    this.perfectSortBy.set(savedPerfectSort ?? 'number');
    this.hundoSortBy.set(savedHundoSort ?? 'number');
    this.costumeSortBy.set(savedCostumeSort ?? sharedSort ?? 'number');
    this.shadowSortBy.set(savedShadowSort ?? sharedSort ?? 'number');
    this.purifiedSortBy.set(savedPurifiedSort ?? 'number');

    // A stored purified mode is ignored while the mode is hidden, so nobody gets stuck in a
    // filter they cannot switch off.
    const savedMode = (Object.keys(MODE_STORAGE_KEYS) as PokemonFilterMode[])
      .find(mode =>
        (mode !== 'purified' || PURIFIED_MODE_VISIBLE) &&
        localStorage.getItem(MODE_STORAGE_KEYS[mode]) === 'true'
      );
    if (savedMode) this.activeMode.set(savedMode);

    // Save state on changes
    effect(() => {
      localStorage.setItem('pokemon_list_search', this.searchQuery());
      localStorage.setItem(SORT_STORAGE_KEYS.shiny, this.shinySortBy());
      localStorage.setItem(SORT_STORAGE_KEYS.perfect, this.perfectSortBy());
      localStorage.setItem(SORT_STORAGE_KEYS.hundo, this.hundoSortBy());
      localStorage.setItem(SORT_STORAGE_KEYS.costume, this.costumeSortBy());
      localStorage.setItem(SORT_STORAGE_KEYS.shadow, this.shadowSortBy());
      localStorage.setItem(SORT_STORAGE_KEYS.purified, this.purifiedSortBy());
      localStorage.removeItem(SHARED_SORT_STORAGE_KEY);

      const active = this.activeMode();
      (Object.keys(MODE_STORAGE_KEYS) as PokemonFilterMode[]).forEach(mode => {
        localStorage.setItem(MODE_STORAGE_KEYS[mode], String(active === mode));
      });
    });
  }

  // Computed signal for filtered and transformed pokemon
  filteredPokemon = computed(() => {
    let list = this._pokemon();
    const query = this.searchQuery().toLowerCase().trim();

    if (query) {
      list = list.filter(p =>
        p.name.toLowerCase().includes(query) ||
        p.candy.toLowerCase().includes(query) ||
        p.dex.toString().includes(query) ||
        p.formName?.toLowerCase().includes(query) ||
        p.costumeName?.toLowerCase().includes(query)
      );
    }

    // Exclude shadow Pokemon from all views except shadowMode and purifiedMode, since purified
    // entries are stored on the shadow records (purifiedDex is set alongside shadowDex).
    if (!this.shadowMode() && !this.purifiedMode()) {
      list = list.filter(p => !p.shadow);
    }

    if (this.shinyMode()) {
      list = list.filter(p => p.shinyDex && p.releaseShiny);
      list = this.sortByDexOrDate(list, this.shinySortBy());
    }

    if (this.luckyMode()) {
      list = list.filter(p => p.luckyDex && p.release);
    }

    if (this.shadowMode()) {
      list = list.filter(p => p.shadow && p.release);
      list = this.sortByDexOrDate(list, this.shadowSortBy());
    }

    if (this.purifiedMode()) {
      list = list.filter(p => p.purifiedDex === true);
      list = this.sortByDexOrDate(list, this.purifiedSortBy());
    }

    if (this.mainMode()) {
      list = list.filter(p => p.mainDex && p.release);
    }

    if (this.xxlMode()) {
      list = list.filter(p => p.xxlDex && p.release);
    }

    if (this.xxsMode()) {
      list = list.filter(p => p.xxsDex && p.release);
    }
    if (this.perfectMode()) {
      list = list.filter(p => p.perfectDex && p.release);
      list = this.sortByDexOrDate(list, this.perfectSortBy());
    }

    if (this.hundoMode()) {
      list = list.filter(p =>
        (p.release) &&
        (p.shadow === false || p.shadow === null || p.shadow === undefined) &&
        (p.mega === false || p.mega === null || p.mega === undefined) &&
        (p.gmaxDex === false || p.gmaxDex === null || p.gmaxDex === undefined) &&
        (p.costume === "" || p.costume === null || p.costume === undefined) &&
        !(p.dmax === true && p.mainDex === false)
      );
      list = this.sortByDexOrDate(list, this.hundoSortBy());
    }

    if (this.costumeMode()) {
      list = list.filter(p =>
        p.release === true &&
        p.costume !== null && p.costume !== undefined && p.costume !== ''
      );
      list = [...list].sort(this.costumeSortBy() === 'releaseDate'
        ? (a, b) => this.compareReleaseDate(a, b)
        : (a, b) => a.dex - b.dex || (a.costumeNumber ?? Infinity) - (b.costumeNumber ?? Infinity));
    }

    return list;
  });

  anyModeActive = computed(() =>
    this.activeMode() !== null || this.searchQuery().trim() !== ''
  );

  /** Toggle a mode on, or off if it is already active. Modes are mutually exclusive. */
  private toggleMode(mode: PokemonFilterMode) {
    this.activeMode.set(this.activeMode() === mode ? null : mode);
  }

  toggleShinyMode() { this.toggleMode('shiny'); }
  toggleLuckyMode() { this.toggleMode('lucky'); }
  toggleMainMode() { this.toggleMode('main'); }
  toggleXXLMode() { this.toggleMode('xxl'); }
  toggleXXSMode() { this.toggleMode('xxs'); }
  toggleShadowMode() { this.toggleMode('shadow'); }
  togglePurifiedMode() { this.toggleMode('purified'); }
  togglePerfectMode() { this.toggleMode('perfect'); }
  toggleHundoMode() { this.toggleMode('hundo'); }
  toggleCostumeMode() { this.toggleMode('costume'); }

  /** Normalise a stored sort value; null when it is missing or unrecognised. */
  private parseSortBy(value: string | null): ListSortBy | null {
    if (value === 'releaseDate') return 'releaseDate';
    if (value === 'number' || value === 'costumeNumber') return 'number';
    return null;
  }

  /** Sort order of the active mode; only sortable modes show the sort row. */
  activeSortBy = computed<ListSortBy>(() => {
    switch (this.activeMode()) {
      case 'shiny': return this.shinySortBy();
      case 'perfect': return this.perfectSortBy();
      case 'hundo': return this.hundoSortBy();
      case 'shadow': return this.shadowSortBy();
      case 'purified': return this.purifiedSortBy();
      case 'costume': return this.costumeSortBy();
      default: return 'number';
    }
  });

  /** True for the modes that offer the dex/date sort row. */
  showsSortRow = computed(() => {
    const mode = this.activeMode();
    return mode !== null && SORTABLE_MODES.includes(mode);
  });

  /** Sets the sort order of the active mode. */
  setActiveSort(sortBy: ListSortBy) {
    switch (this.activeMode()) {
      case 'shiny': this.shinySortBy.set(sortBy); break;
      case 'perfect': this.perfectSortBy.set(sortBy); break;
      case 'hundo': this.hundoSortBy.set(sortBy); break;
      case 'shadow': this.shadowSortBy.set(sortBy); break;
      case 'purified': this.purifiedSortBy.set(sortBy); break;
      case 'costume': this.costumeSortBy.set(sortBy); break;
    }
  }

  /** Pokédex order, or oldest release first when the mode is sorted by date. */
  private sortByDexOrDate(list: Pokemon[], sortBy: ListSortBy): Pokemon[] {
    return [...list].sort(sortBy === 'releaseDate'
      ? (a, b) => this.compareReleaseDate(a, b)
      : (a, b) => a.dex - b.dex);
  }

  /** Oldest release first; entries without a date sink to the bottom, ties keep dex order. */
  private compareReleaseDate(a: Pokemon, b: Pokemon): number {
    const da = a.releaseDate ? new Date(a.releaseDate).getTime() : Infinity;
    const db = b.releaseDate ? new Date(b.releaseDate).getTime() : Infinity;
    return da - db || a.dex - b.dex;
  }

  getTrainerBoolStatus(pokemon: Pokemon, trainerName: string, field: keyof TrainerStatus): string {
    const status = pokemon.trainer?.find(t => t.name === trainerName);
    if (!status) return 'btn-danger';
    return (status as any)[field] ? 'btn-success' : 'btn-danger';
  }

  toggleTrainerCostume(pokemon: Pokemon, trainerName: string) {
    if (!this.canEdit(trainerName) || !pokemon._id) return;

    const trainers = [...(pokemon.trainer || [])];
    const index = trainers.findIndex(t => t.name === trainerName);

    if (index !== -1) {
      trainers[index] = { ...trainers[index], costume: !(trainers[index] as any).costume };
    } else {
      trainers.push({ name: trainerName, costume: true } as any);
    }

    this.pokemonService.update(pokemon._id, { ...pokemon, trainer: trainers }).subscribe({
      next: () => this.toastService.show('Success', `Updated Costume status for ${pokemon.name}`, { classname: 'bg-success text-light' }),
      error: (err) => this.toastService.show('Error', `Failed to update status: ${err.message}`, { classname: 'bg-danger text-light' })
    });
  }

  getTrainerPerfectStatus(pokemon: Pokemon, trainerName: string): string {
    const status = pokemon.trainer?.find(t => t.name === trainerName);
    return status?.perfect ? 'text-success' : 'text-danger'; // Red circle for Perfect/Hundo
  }

  toggleTrainerPerfect(pokemon: Pokemon, trainerName: string) {
    if (!this.canEdit(trainerName) || !pokemon._id) return;

    const trainers = [...(pokemon.trainer || [])];
    const index = trainers.findIndex(t => t.name === trainerName);

    if (index !== -1) {
      trainers[index] = { ...trainers[index], perfect: !trainers[index].perfect };
    } else {
      trainers.push({ name: trainerName, perfect: true });
    }

    this.pokemonService.update(pokemon._id, { ...pokemon, trainer: trainers }).subscribe({
      next: () => this.toastService.show('Success', `Updated Perfect status for ${pokemon.name}`, { classname: 'bg-success text-light' }),
      error: (err) => this.toastService.show('Error', `Failed to update status: ${err.message}`, { classname: 'bg-danger text-light' })
    });
  }

  toggleTrainerShadow(pokemon: Pokemon, trainerName: string) {
    if (!this.canEdit(trainerName) || !pokemon._id) return;

    const trainers = [...(pokemon.trainer || [])];
    const index = trainers.findIndex(t => t.name === trainerName);

    if (index !== -1) {
      trainers[index] = { ...trainers[index], shadow: !trainers[index].shadow };
    } else {
      trainers.push({ name: trainerName, shadow: true });
    }

    this.pokemonService.update(pokemon._id, { ...pokemon, trainer: trainers }).subscribe({
      next: () => this.toastService.show('Success', `Updated Shadow status for ${pokemon.name}`, { classname: 'bg-success text-light' }),
      error: (err) => this.toastService.show('Error', `Failed to update status: ${err.message}`, { classname: 'bg-danger text-light' })
    });
  }

  toggleTrainerPurified(pokemon: Pokemon, trainerName: string) {
    if (!this.canEdit(trainerName) || !pokemon._id) return;

    const trainers = [...(pokemon.trainer || [])];
    const index = trainers.findIndex(t => t.name === trainerName);

    if (index !== -1) {
      trainers[index] = { ...trainers[index], purified: !(trainers[index] as any).purified };
    } else {
      trainers.push({ name: trainerName, purified: true } as any);
    }

    this.pokemonService.update(pokemon._id, { ...pokemon, trainer: trainers }).subscribe({
      next: () => this.toastService.show('Success', `Updated Purified status for ${pokemon.name}`, { classname: 'bg-success text-light' }),
      error: (err) => this.toastService.show('Error', `Failed to update status: ${err.message}`, { classname: 'bg-danger text-light' })
    });
  }

  getTrainerHundoStatus(pokemon: Pokemon, trainerName: string, field: 'maleHundo' | 'femaleHundo' | 'unknownHundo'): string {
    const status = pokemon.trainer?.find(t => t.name === trainerName);
    if (!status) return 'btn-danger';
    return status[field] ? 'btn-success' : 'btn-danger';
  }

  toggleTrainerHundo(pokemon: Pokemon, trainerName: string, field: 'maleHundo' | 'femaleHundo' | 'unknownHundo') {
    if (!this.canEdit(trainerName) || !pokemon._id) return;

    const trainers = [...(pokemon.trainer || [])];
    const index = trainers.findIndex(t => t.name === trainerName);

    if (index !== -1) {
      trainers[index] = { ...trainers[index], [field]: !(trainers[index] as any)[field] };
    } else {
      trainers.push({ name: trainerName, [field]: true } as any);
    }

    this.pokemonService.update(pokemon._id, { ...pokemon, trainer: trainers }).subscribe({
      next: () => this.toastService.show('Success', `Updated Hundo status for ${pokemon.name}`, { classname: 'bg-success text-light' }),
      error: (err) => this.toastService.show('Error', `Failed to update status: ${err.message}`, { classname: 'bg-danger text-light' })
    });
  }

  canEdit(trainerName?: string): boolean {
    const user = this.authService.user();
    if (!user) {
      this.toastService.show('Unauthorized', 'Please login to perform this action', { classname: 'bg-danger text-light' });
      return false;
    }

    const hasProperRole = user.role === 'admin' || user.role === 'moderator';
    const isOwner = trainerName && user.name === trainerName;

    if (!hasProperRole && !isOwner) {
      this.toastService.show('Permission Denied', 'You do not have the proper role to change this data', { classname: 'bg-danger text-light' });
      return false;
    }

    return true;
  }

  addPokemon() {
    if (!this.canEdit()) return;
    if (this.newPokemon.name && this.newPokemon.dex > 0) {
      this.pokemonService.create(this.newPokemon).subscribe({
        next: (p) => {
          this.toastService.show('Success', `Added ${p.name} to the list`, { classname: 'bg-success text-light' });
          this.newPokemon = { dex: 0, name: '', candy: '', region: 'KANTO', formName: '', costumeName: '' };
          // Close modal manually
          const closeBtn = document.getElementById('closeModal');
          closeBtn?.click();
        },
        error: (err) => this.toastService.show('Error', `Failed to add Pokemon: ${err.message}`, { classname: 'bg-danger text-light' })
      });
    }
  }

  trackById(index: number, item: Pokemon): string {
    return item._id!;
  }

  trackByTrainerName(index: number, item: Trainer): string {
    return item.name;
  }

  handleImageError(event: any) {
    event.target.src = this.defaultImage;
  }

  toggleTrainerShiny(pokemon: Pokemon, trainerName: string) {
    if (!this.canEdit(trainerName)) return;

    const updatedPokemon = { ...pokemon };
    if (!updatedPokemon.trainer) {
      updatedPokemon.trainer = [];
    }

    const trainerIndex = updatedPokemon.trainer.findIndex(t => t.name === trainerName);
    if (trainerIndex !== -1) {
      updatedPokemon.trainer[trainerIndex] = {
        ...updatedPokemon.trainer[trainerIndex],
        shiny: !updatedPokemon.trainer[trainerIndex].shiny
      };
    } else {
      updatedPokemon.trainer.push({ name: trainerName, shiny: true });
    }

    if (pokemon._id) {
      this.pokemonService.update(pokemon._id, updatedPokemon).subscribe({
        next: () => this.toastService.show('Success', `Updated Shiny status for ${pokemon.name}`, { classname: 'bg-success text-light' }),
        error: (err) => this.toastService.show('Error', `Failed to update status: ${err.message}`, { classname: 'bg-danger text-light' })
      });
    }
  }

  toggleTrainerXXL(pokemon: Pokemon, trainerName: string) {
    if (!this.canEdit(trainerName)) return;

    const updatedPokemon = { ...pokemon };
    if (!updatedPokemon.trainer) {
      updatedPokemon.trainer = [];
    }

    const trainerIndex = updatedPokemon.trainer.findIndex(t => t.name === trainerName);
    if (trainerIndex !== -1) {
      updatedPokemon.trainer[trainerIndex] = {
        ...updatedPokemon.trainer[trainerIndex],
        xxl: !updatedPokemon.trainer[trainerIndex].xxl
      };
    } else {
      updatedPokemon.trainer.push({ name: trainerName, xxl: true });
    }

    if (pokemon._id) {
      this.pokemonService.update(pokemon._id, updatedPokemon).subscribe({
        next: () => this.toastService.show('Success', `Updated XXL status for ${pokemon.name}`, { classname: 'bg-success text-light' }),
        error: (err) => this.toastService.show('Error', `Failed to update status: ${err.message}`, { classname: 'bg-danger text-light' })
      });
    }
  }

  getTrainerXXLStatus(pokemon: Pokemon, trainerName: string): string | null {
    const status = pokemon.trainer?.find(t => t.name === trainerName);
    if (!status) return null;
    return status.xxl ? 'text-success' : 'text-danger';
  }

  toggleTrainerXXS(pokemon: Pokemon, trainerName: string) {
    if (!this.canEdit(trainerName)) return;

    const updatedPokemon = { ...pokemon };
    if (!updatedPokemon.trainer) {
      updatedPokemon.trainer = [];
    }

    const trainerIndex = updatedPokemon.trainer.findIndex(t => t.name === trainerName);
    if (trainerIndex !== -1) {
      updatedPokemon.trainer[trainerIndex] = {
        ...updatedPokemon.trainer[trainerIndex],
        xxs: !updatedPokemon.trainer[trainerIndex].xxs
      };
    } else {
      updatedPokemon.trainer.push({ name: trainerName, xxs: true });
    }

    if (pokemon._id) {
      this.pokemonService.update(pokemon._id, updatedPokemon).subscribe({
        next: () => this.toastService.show('Success', `Updated XXS status for ${pokemon.name}`, { classname: 'bg-success text-light' }),
        error: (err) => this.toastService.show('Error', `Failed to update status: ${err.message}`, { classname: 'bg-danger text-light' })
      });
    }
  }

  getTrainerXXSStatus(pokemon: Pokemon, trainerName: string): string | null {
    const status = pokemon.trainer?.find(t => t.name === trainerName);
    if (!status) return null;
    return status.xxs ? 'text-success' : 'text-danger';
  }

  toggleTrainerLucky(pokemon: Pokemon, trainerName: string) {
    if (!this.canEdit(trainerName)) return;

    const updatedPokemon = { ...pokemon };
    if (!updatedPokemon.trainer) {
      updatedPokemon.trainer = [];
    }

    const trainerIndex = updatedPokemon.trainer.findIndex(t => t.name === trainerName);
    if (trainerIndex !== -1) {
      updatedPokemon.trainer[trainerIndex] = {
        ...updatedPokemon.trainer[trainerIndex],
        lucky: !updatedPokemon.trainer[trainerIndex].lucky
      };
    } else {
      updatedPokemon.trainer.push({ name: trainerName, lucky: true });
    }

    if (pokemon._id) {
      this.pokemonService.update(pokemon._id, updatedPokemon).subscribe({
        next: () => this.toastService.show('Success', `Updated Lucky status for ${pokemon.name}`, { classname: 'bg-success text-light' }),
        error: (err) => this.toastService.show('Error', `Failed to update status: ${err.message}`, { classname: 'bg-danger text-light' })
      });
    }
  }

  getTrainerLuckyStatus(pokemon: Pokemon, trainerName: string): string | null {
    const status = pokemon.trainer?.find(t => t.name === trainerName);
    if (!status) return null;
    return status.lucky ? 'text-success' : 'text-danger';
  }

  getTrainerShinyStatus(pokemon: Pokemon, trainerName: string): string | null {
    const status = pokemon.trainer?.find(t => t.name === trainerName);
    if (!status) return null;
    return status.shiny ? 'text-success' : 'text-danger';
  }
}

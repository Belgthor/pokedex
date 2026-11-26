import { Injectable, signal } from '@angular/core';

export interface ToastInfo {
    header: string;
    body: string;
    delay?: number;
    classname?: string;
}

/**
 * How many toasts may be on screen at once. Making changes quickly (tapping several cards in a
 * row) used to stack one toast per change up the whole viewport; past this many, the oldest is
 * dropped and the newest stays visible. Narrow screens wrap the messages onto more lines, so
 * they keep one fewer.
 */
const MAX_VISIBLE_TOASTS = 3;
const MAX_VISIBLE_TOASTS_NARROW = 2;
const NARROW_SCREEN = 576;

function maxVisibleToasts(): number {
    return window.innerWidth < NARROW_SCREEN ? MAX_VISIBLE_TOASTS_NARROW : MAX_VISIBLE_TOASTS;
}

@Injectable({ providedIn: 'root' })
export class ToastService {
    toasts = signal<ToastInfo[]>([]);

    show(header: string, body: string, options: any = {}) {
        this.toasts.update(toasts => {
            // Repeating a message that is already on screen replaces it (a new object, so
            // ng-bootstrap restarts its timer) instead of stacking an identical copy.
            const withoutDuplicate = toasts.filter(t => t.header !== header || t.body !== body);
            const next = [...withoutDuplicate, { header, body, ...options }];
            return next.slice(-maxVisibleToasts());
        });
    }

    remove(toast: ToastInfo) {
        this.toasts.update(toasts => toasts.filter(t => t !== toast));
    }

    clear() {
        this.toasts.set([]);
    }
}

import { Component, inject } from '@angular/core';
import { NgFor } from '@angular/common';
import { NgbToastModule } from '@ng-bootstrap/ng-bootstrap';
import { ToastService } from '../../services/toast.service';

@Component({
  selector: 'app-toasts-container',
  standalone: true,
  imports: [NgbToastModule, NgFor],
  template: `
    <div class="toast-container position-fixed bottom-0 end-0 p-3" style="z-index: 9999">
      <ngb-toast
        *ngFor="let toast of toastService.toasts()"
        [class]="toast.classname"
        [autohide]="true"
        [delay]="toast.delay || 5000"
        (hidden)="toastService.remove(toast)"
      >
        <ng-template ngbToastHeader>
          <strong class="me-auto">{{ toast.header }}</strong>
        </ng-template>
        {{ toast.body }}
      </ngb-toast>
    </div>
  `
})
export class ToastsContainer {
  toastService = inject(ToastService);
}

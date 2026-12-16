import { HttpClient, HttpParams } from '@angular/common/http';
import { Injectable, inject } from '@angular/core';
import type { HolderType, Month, Tag, TagInput, TagPatch, TagSummary } from '@gefinc/core-models';
import { Observable } from 'rxjs';
import { API_BASE_URL } from './api.tokens';

export interface TagSummaryFilter {
  month?: Month;
  dateFrom?: string;
  dateTo?: string;
  tagIds?: number[];
  holderType?: HolderType;
}

/** CRUD de tags reutilizáveis do usuário e resumo financeiro consolidado por tag. */
@Injectable({ providedIn: 'root' })
export class TagsApi {
  private readonly http = inject(HttpClient);
  private readonly base = inject(API_BASE_URL);

  list(): Observable<Tag[]> {
    return this.http.get<Tag[]>(`${this.base}/tags`);
  }

  create(input: TagInput): Observable<Tag> {
    return this.http.post<Tag>(`${this.base}/tags`, input);
  }

  update(id: number, patch: TagPatch): Observable<Tag> {
    return this.http.patch<Tag>(`${this.base}/tags/${id}`, patch);
  }

  remove(id: number): Observable<void> {
    return this.http.delete<void>(`${this.base}/tags/${id}`);
  }

  summary(filter: TagSummaryFilter = {}): Observable<TagSummary> {
    let params = new HttpParams();
    if (filter.month) {
      params = params.set('month', filter.month);
    }
    if (filter.dateFrom) {
      params = params.set('dateFrom', filter.dateFrom);
    }
    if (filter.dateTo) {
      params = params.set('dateTo', filter.dateTo);
    }
    if (filter.holderType) {
      params = params.set('holderType', filter.holderType);
    }
    if (filter.tagIds && filter.tagIds.length > 0) {
      for (const id of filter.tagIds) {
        params = params.append('tagIds', String(id));
      }
    }
    return this.http.get<TagSummary>(`${this.base}/tags/summary`, { params });
  }
}

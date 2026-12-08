'use client';

import { useTransition } from 'react';
import { useRouter } from 'next/navigation';
import { usePendingQueryParams } from '@/hooks/usePendingQueryParams';
import { Button } from '@/components/ui/shadcn/button';
import {
  Select,
  SelectContent,
  SelectItem,
  SelectTrigger,
  SelectValue,
} from '@/components/ui/shadcn/select';
import { FilterBar, FilterChip, FilterField } from '@/components/patterns';
import { exportToCsv } from '@/lib/export-csv';
import { Archive, CheckCircle2, Clock, Download, Globe, Lock } from 'lucide-react';

export type PostmortemsFiltersProps = {
  currentStatus?: string;
  currentVisibility?: 'PUBLIC' | 'PRIVATE';
  /** Draft and archived postmortems are offered only to people allowed to read them. */
  canViewDrafts?: boolean;
  currentSearch?: string;
  currentServiceId?: string;
  services: Array<{ id: string; name: string }>;
  counts?: {
    all: number;
    published: number;
    drafts: number;
    archived: number;
    public: number;
    private: number;
  };
  postmortemsData: Array<{
    id: string;
    title: string;
    status: string;
    isPublic?: boolean | null;
    createdAt: Date | string;
    incident: {
      id: string;
      title: string;
      service: { name: string };
    };
    createdBy?: { name: string | null; email: string | null } | null;
  }>;
};

export default function PostmortemsFilters({
  currentStatus = 'ALL',
  currentVisibility,
  canViewDrafts = true,
  currentSearch = '',
  currentServiceId = 'ALL',
  services = [],
  counts,
  postmortemsData = [],
}: PostmortemsFiltersProps) {
  const router = useRouter();
  const { buildQuery, resetPendingQuery } = usePendingQueryParams();
  const [, startTransition] = useTransition();

  const updateParam = (
    key: string,
    value: string,
    { replace = false }: { replace?: boolean } = {}
  ) => {
    const { nextQuery } = buildQuery(params => {
      if (!value || value === 'ALL') {
        params.delete(key);
      } else {
        params.set(key, value);
      }
      params.delete('page'); // Reset to page 1
    });

    const nextUrl = nextQuery ? `/postmortems?${nextQuery}` : '/postmortems';
    startTransition(() => {
      if (replace) router.replace(nextUrl, { scroll: false });
      else router.push(nextUrl, { scroll: false });
    });
  };

  const activeStatus = currentStatus && currentStatus !== 'ALL' ? currentStatus : '';
  const activeVisibility = currentVisibility ?? '';

  const hasActiveFilters =
    Boolean(activeStatus) ||
    Boolean(activeVisibility) ||
    Boolean(currentSearch) ||
    Boolean(currentServiceId && currentServiceId !== 'ALL');

  const handleReset = () => {
    resetPendingQuery();
    startTransition(() => {
      router.push('/postmortems', { scroll: false });
    });
  };

  const handleExportCsv = () => {
    exportToCsv(
      `postmortems-export-${new Date().toISOString().slice(0, 10)}`,
      [
        { header: 'Postmortem ID', accessor: 'id' },
        { header: 'Title', accessor: 'title' },
        { header: 'Status', accessor: 'status' },
        {
          header: 'Visibility',
          accessor: row => (row.isPublic === false ? 'Private' : row.isPublic ? 'Public' : ''),
        },
        { header: 'Incident ID', accessor: row => row.incident?.id ?? '' },
        { header: 'Incident Title', accessor: row => row.incident?.title ?? '' },
        { header: 'Service', accessor: row => row.incident?.service?.name ?? '' },
        {
          header: 'Author',
          accessor: row => row.createdBy?.name || row.createdBy?.email || 'System',
        },
        {
          header: 'Created At',
          accessor: row => new Date(row.createdAt).toISOString(),
        },
      ],
      postmortemsData
    );
  };

  const toggleStatus = (value: string) =>
    updateParam('status', activeStatus === value ? 'ALL' : value);
  const toggleVisibility = (value: 'PUBLIC' | 'PRIVATE') =>
    updateParam('visibility', activeVisibility === value ? 'ALL' : value);

  return (
    <FilterBar
      chips={
        <>
          <FilterChip
            active={!activeStatus}
            count={counts?.all}
            onClick={() => updateParam('status', 'ALL')}
          >
            All
          </FilterChip>
          <FilterChip
            tone="ok"
            icon={<CheckCircle2 />}
            active={activeStatus === 'PUBLISHED'}
            count={counts?.published}
            onClick={() => toggleStatus('PUBLISHED')}
          >
            Published
          </FilterChip>
          {canViewDrafts && (
            <>
              <FilterChip
                tone="elevated"
                icon={<Clock />}
                active={activeStatus === 'DRAFT'}
                count={counts?.drafts}
                onClick={() => toggleStatus('DRAFT')}
              >
                Drafts
              </FilterChip>
              <FilterChip
                icon={<Archive />}
                active={activeStatus === 'ARCHIVED'}
                count={counts?.archived}
                onClick={() => toggleStatus('ARCHIVED')}
              >
                Archived
              </FilterChip>
            </>
          )}
          <span aria-hidden="true" className="mx-1 hidden h-4 w-px bg-border sm:block" />
          <FilterChip active={!activeVisibility} onClick={() => updateParam('visibility', 'ALL')}>
            All visibility
          </FilterChip>
          <FilterChip
            tone="ok"
            icon={<Globe />}
            active={activeVisibility === 'PUBLIC'}
            count={counts?.public}
            onClick={() => toggleVisibility('PUBLIC')}
          >
            Public
          </FilterChip>
          <FilterChip
            icon={<Lock />}
            active={activeVisibility === 'PRIVATE'}
            count={counts?.private}
            onClick={() => toggleVisibility('PRIVATE')}
          >
            Private
          </FilterChip>
        </>
      }
      search={{
        value: currentSearch,
        onChange: val => updateParam('search', val.trim(), { replace: true }),
        placeholder: 'Search postmortems, incidents, services...',
        label: 'Search postmortems',
        debounceMs: 250,
      }}
      hasActiveFilters={hasActiveFilters}
      onClearAll={handleReset}
      filters={
        <>
          {services.length > 0 && (
            <FilterField label="Service" htmlFor="postmortem-filter-service">
              <Select
                value={currentServiceId || 'ALL'}
                onValueChange={val => updateParam('serviceId', val)}
              >
                <SelectTrigger id="postmortem-filter-service" className="h-9 w-[170px] text-sm">
                  <SelectValue placeholder="Service" />
                </SelectTrigger>
                <SelectContent>
                  <SelectItem value="ALL">All Services</SelectItem>
                  {services.map(svc => (
                    <SelectItem key={svc.id} value={svc.id}>
                      {svc.name}
                    </SelectItem>
                  ))}
                </SelectContent>
              </Select>
            </FilterField>
          )}
        </>
      }
      actions={
        <Button
          variant="outline"
          size="sm"
          onClick={handleExportCsv}
          disabled={postmortemsData.length === 0}
          className="h-9 gap-1.5 text-xs shadow-xs"
        >
          <Download className="h-3.5 w-3.5 text-muted-foreground" />
          <span>Export CSV</span>
        </Button>
      }
    />
  );
}

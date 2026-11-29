import React, { memo } from 'react';

interface PackageListToolbarProps {
  searchQuery: string;
  onSearchQueryChange: (value: string) => void;
  courierFilter: string;
  onCourierFilterChange: (value: string) => void;
  courierOptions: string[];
  sortBy: 'time' | 'location';
  onSortByChange: (value: 'time' | 'location') => void;
  sortDirection: 'asc' | 'desc';
  onToggleSortDirection: () => void;
  selectionMode: boolean;
  selectedCount: number;
  onBatchPickUp: () => void;
  onBatchDelete: () => void;
  onSelectAll: () => void;
  onClearSelection: () => void;
  showFilterPanel: boolean;
}

const PackageListToolbar: React.FC<PackageListToolbarProps> = ({
  searchQuery,
  onSearchQueryChange,
  courierFilter,
  onCourierFilterChange,
  courierOptions,
  sortBy,
  onSortByChange,
  sortDirection,
  onToggleSortDirection,
  selectionMode,
  selectedCount,
  onBatchPickUp,
  onBatchDelete,
  onSelectAll,
  onClearSelection,
  showFilterPanel,
}) => {
  if (!showFilterPanel && !selectionMode) {
    return null;
  }

  return (
    <div className="mt-2.5 space-y-2 animate-fade-in">
      {showFilterPanel && (
        <div className="flex items-center gap-2">
          <div className="flex-1 relative">
            <svg
              xmlns="http://www.w3.org/2000/svg"
              viewBox="0 0 20 20"
              fill="currentColor"
              className="w-4 h-4 absolute left-3 top-1/2 -translate-y-1/2 text-slate-400"
            >
              <path
                fillRule="evenodd"
                d="M9 3.5a5.5 5.5 0 100 11 5.5 5.5 0 000-11zM2 9a7 7 0 1112.452 4.391l3.328 3.329a.75.75 0 11-1.06 1.06l-3.329-3.328A7 7 0 012 9z"
                clipRule="evenodd"
              />
            </svg>
            <input
              type="search"
              value={searchQuery}
              onChange={(event) => onSearchQueryChange(event.target.value)}
              placeholder="搜取件码/地点…"
              aria-label="搜索包裹"
              className="w-full pl-8 pr-2.5 py-1.5 rounded-xl bg-white dark:bg-slate-800/90 text-[13px] text-slate-900 dark:text-white placeholder-slate-400 outline-none border border-slate-200/80 dark:border-slate-700 focus:border-blue-500"
            />
          </div>

          <select
            value={courierFilter}
            onChange={(event) => onCourierFilterChange(event.target.value)}
            aria-label="按快递公司筛选"
            className="max-w-[82px] py-1.5 px-1.5 rounded-xl bg-white dark:bg-slate-800/90 border border-slate-200/80 dark:border-slate-700 text-[12px] font-medium text-slate-700 dark:text-slate-200 outline-none"
          >
            <option value="all">全部快递</option>
            {courierOptions.map((courierName) => (
              <option key={courierName} value={courierName}>
                {courierName}
              </option>
            ))}
          </select>

          <button
            type="button"
            onClick={() => onSortByChange(sortBy === 'time' ? 'location' : 'time')}
            aria-label="切换排序方式"
            className="px-2 py-1.5 rounded-xl bg-white dark:bg-slate-800/90 border border-slate-200/80 dark:border-slate-700 text-[12px] font-medium text-slate-700 dark:text-slate-200 active-scale flex-shrink-0"
          >
            {sortBy === 'time' ? '时间' : '地点'}
          </button>

          <button
            type="button"
            onClick={onToggleSortDirection}
            aria-label={sortDirection === 'asc' ? '切换为降序' : '切换为升序'}
            className="w-8 h-8 flex items-center justify-center rounded-xl bg-white dark:bg-slate-800/90 border border-slate-200/80 dark:border-slate-700 text-slate-600 dark:text-slate-300 active-scale flex-shrink-0"
          >
            {sortDirection === 'asc' ? (
              <svg
                xmlns="http://www.w3.org/2000/svg"
                viewBox="0 0 20 20"
                fill="currentColor"
                className="w-4 h-4"
              >
                <path
                  fillRule="evenodd"
                  d="M10 17a.75.75 0 01-.75-.75V5.612L5.29 9.77a.75.75 0 01-1.08-1.04l5.25-5.5a.75.75 0 011.08 0l5.25 5.5a.75.75 0 11-1.08 1.04l-3.96-4.158V16.25A.75.75 0 0110 17z"
                  clipRule="evenodd"
                />
              </svg>
            ) : (
              <svg
                xmlns="http://www.w3.org/2000/svg"
                viewBox="0 0 20 20"
                fill="currentColor"
                className="w-4 h-4"
              >
                <path
                  fillRule="evenodd"
                  d="M10 3a.75.75 0 01.75.75v10.638l3.96-4.158a.75.75 0 111.08 1.04l-5.25 5.5a.75.75 0 01-1.08 0l-5.25-5.5a.75.75 0 111.08-1.04l3.96 4.158V3.75A.75.75 0 0110 3z"
                  clipRule="evenodd"
                />
              </svg>
            )}
          </button>
        </div>
      )}

      {selectionMode && (
        <div className="flex items-center justify-between gap-2 px-3 py-2 rounded-xl bg-white dark:bg-slate-800/90 border border-slate-200/80 dark:border-slate-700">
          <div className="flex items-center gap-3">
            <button
              type="button"
              onClick={onSelectAll}
              className="text-xs font-semibold text-blue-600 dark:text-blue-400"
            >
              全选
            </button>
            <button
              type="button"
              onClick={onClearSelection}
              className="text-xs font-medium text-slate-500 dark:text-slate-400"
            >
              清空
            </button>
            <span className="text-xs text-slate-500 dark:text-slate-400">
              已选 {selectedCount}
            </span>
          </div>
          <div className="flex items-center gap-2">
            <button
              type="button"
              disabled={selectedCount === 0}
              onClick={onBatchPickUp}
              className="px-3 py-1 rounded-lg text-xs font-semibold bg-emerald-500 text-white disabled:opacity-40 active-scale"
            >
              批量已取
            </button>
            <button
              type="button"
              disabled={selectedCount === 0}
              onClick={onBatchDelete}
              className="px-3 py-1 rounded-lg text-xs font-semibold bg-rose-500 text-white disabled:opacity-40 active-scale"
            >
              批量删除
            </button>
          </div>
        </div>
      )}
    </div>
  );
};

export default memo(PackageListToolbar);

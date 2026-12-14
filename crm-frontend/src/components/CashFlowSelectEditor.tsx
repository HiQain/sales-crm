import { useEffect, useMemo, useRef, useState } from 'react';
import type { CustomCellEditorProps } from 'ag-grid-react';
import { Loader2, Plus } from 'lucide-react';

export interface CashFlowSelectEditorParams {
  options: string[];
  onAddOption: (value: string) => Promise<void>;
}

type Props = CustomCellEditorProps<unknown, string> & CashFlowSelectEditorParams;

// Searchable dropdown for a Cash Flow cell, with a + button that adds what was typed as a new option.
export default function CashFlowSelectEditor({ value, onValueChange, stopEditing, options, onAddOption }: Props) {
  const [search, setSearch] = useState('');
  const [highlighted, setHighlighted] = useState(0);
  const [adding, setAdding] = useState(false);
  const inputRef = useRef<HTMLInputElement>(null);
  const listRef = useRef<HTMLUListElement>(null);
  const containerRef = useRef<HTMLDivElement>(null);

  const trimmed = search.trim();
  const filtered = useMemo(
    () => options.filter((option) => option.toLowerCase().includes(trimmed.toLowerCase())),
    [options, trimmed],
  );
  const canAdd = trimmed !== '' && !options.some((option) => option.toLowerCase() === trimmed.toLowerCase());

  useEffect(() => {
    inputRef.current?.focus();
  }, []);

  // Close (keeping the current value) when the user clicks anywhere outside the dropdown.
  useEffect(() => {
    const onPointerDown = (event: PointerEvent) => {
      if (containerRef.current && !containerRef.current.contains(event.target as Node)) {
        stopEditing(true);
      }
    };
    document.addEventListener('pointerdown', onPointerDown, true);
    return () => document.removeEventListener('pointerdown', onPointerDown, true);
  }, [stopEditing]);

  useEffect(() => {
    setHighlighted(0);
  }, [trimmed]);

  useEffect(() => {
    listRef.current?.children[highlighted]?.scrollIntoView({ block: 'nearest' });
  }, [highlighted]);

  const choose = (option: string) => {
    onValueChange(option);
    setTimeout(() => stopEditing());
  };

  const addOption = async () => {
    if (!canAdd || adding) return;
    setAdding(true);
    try {
      await onAddOption(trimmed);
      choose(trimmed);
    } catch (error) {
      console.error('Failed to add option:', error);
      setAdding(false);
    }
  };

  const onKeyDown = (event: React.KeyboardEvent<HTMLInputElement>) => {
    if (event.key === 'Escape') {
      event.preventDefault();
      stopEditing(true);
    } else if (event.key === 'ArrowDown') {
      event.preventDefault();
      setHighlighted((index) => Math.min(index + 1, filtered.length - 1));
    } else if (event.key === 'ArrowUp') {
      event.preventDefault();
      setHighlighted((index) => Math.max(index - 1, 0));
    } else if (event.key === 'Enter') {
      event.preventDefault();
      if (filtered[highlighted] !== undefined) choose(filtered[highlighted]);
      else if (canAdd) void addOption();
    }
  };

  return (
    <div ref={containerRef} className="w-60 rounded-md border border-slate-200 bg-white text-xs text-slate-700 shadow-lg">
      <div className="flex items-center gap-1 border-b border-slate-200 p-1.5">
        <input
          ref={inputRef}
          value={search}
          onChange={(event) => setSearch(event.target.value)}
          onKeyDown={onKeyDown}
          placeholder="Search or type a new option..."
          className="min-w-0 flex-1 rounded border border-slate-300 px-2 py-1 focus:outline-none focus:ring-2 focus:ring-indigo-500"
        />
        <button
          type="button"
          onClick={() => void addOption()}
          disabled={!canAdd || adding}
          title={canAdd ? `Add "${trimmed}" as a new option` : 'Type a new option, then click + to add it'}
          aria-label="Add option"
          className="flex h-7 w-7 shrink-0 items-center justify-center rounded bg-indigo-600 text-white transition-colors hover:bg-indigo-700 disabled:cursor-not-allowed disabled:bg-slate-200 disabled:text-slate-400"
        >
          {adding ? <Loader2 size={14} className="animate-spin" /> : <Plus size={14} />}
        </button>
      </div>

      <ul ref={listRef} className="max-h-64 overflow-y-auto py-1">
        {filtered.map((option, index) => (
          <li key={option}>
            <button
              type="button"
              onMouseDown={(event) => event.preventDefault()}
              onClick={() => choose(option)}
              onMouseEnter={() => setHighlighted(index)}
              className={`block w-full px-3 py-1.5 text-left ${index === highlighted ? 'bg-slate-100' : ''} ${option === value ? 'font-semibold text-indigo-700' : ''}`}
            >
              {option}
            </button>
          </li>
        ))}
        {filtered.length === 0 && (
          <li className="px-3 py-1.5 text-slate-400">
            {canAdd ? `No match. Press Enter or + to add "${trimmed}".` : 'No options'}
          </li>
        )}
      </ul>

      {value && (
        <button
          type="button"
          onClick={() => choose('')}
          className="block w-full border-t border-slate-200 px-3 py-1.5 text-left text-slate-500 hover:bg-slate-50"
        >
          Clear
        </button>
      )}
    </div>
  );
}

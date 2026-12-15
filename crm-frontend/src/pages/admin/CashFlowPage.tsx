import { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import { AgGridReact } from 'ag-grid-react';
import type {
  CellValueChangedEvent,
  ColDef,
  ColumnMovedEvent,
  ColumnResizedEvent,
  ICellRendererParams,
  RowClassParams,
  ValueFormatterParams,
  ValueParserParams,
} from 'ag-grid-community';
import { ModuleRegistry, themeQuartz } from 'ag-grid-community';
import { AllEnterpriseModule } from 'ag-grid-enterprise';
import { Loader2, Search, Trash2 } from 'lucide-react';
import apiClient from '../../api/client';
import ConfirmDialog from '../../components/ConfirmDialog';
import CashFlowSelectEditor, { type CashFlowSelectEditorParams } from '../../components/CashFlowSelectEditor';
import { getColumnVisibilityId } from '../../components/ColumnVisibilityMenu';
import { getSelectedCompanyId } from '../../utils/company';
import { loadColumnLayout, mergeOrderedIds, saveColumnLayout } from '../../utils/columnLayout';
import { formatDateDisplay } from '../../utils/date';
import { handleGridCellCopy } from '../../utils/gridClipboard';

ModuleRegistry.registerModules([AllEnterpriseModule]);

interface CashFlow {
  id: number;
  entry_date: string;
  debit: number;
  credit: number;
  notes: string;
  platform: string;
  payment_method: string;
  company: string;
  usd: number;
  rate: number;
  // Typed-in values; null means the page calculates them.
  balance: number | null;
  pkr: number | null;
  created_at?: string;
}

// In the grid, balance and pkr hold what is shown: the typed-in value, or else the calculated one.
type GridCashFlow = Omit<CashFlow, 'balance' | 'pkr'> & { balance: number | null; pkr: number | null; __isDraft?: boolean };

const gridTheme = themeQuartz.withParams({
  backgroundColor: 'rgba(255, 255, 255)',
  headerBackgroundColor: 'rgba(0, 0, 0, 0.05)',
  headerTextColor: 'oklch(37.2% 0.044 257.287)',
  headerFontWeight: 'bold',
  textColor: 'oklch(44.6% 0.043 257.281)',
  fontSize: '12px',
  headerHeight: 34,
  rowHeight: 28,
  cellHorizontalPaddingScale: 0.45,
  headerColumnBorder: true,
});

const dividerStyle = { borderRight: '1px solid rgba(148, 163, 184, 0.45)' };

const PAYMENT_METHODS = [
  'Charles Schwab',
  'HSBC',
  'Capital One',
  'US Bank',
  'AMEX Business',
  'Stripe DS',
  'Stripe USLAW',
  'PayPal Shiraz',
  'Stripe NX-R',
  'Slash Bank',
  'Wise Shiraz',
  'AMX CC',
  'Capital One CC',
  'HSBC CC',
  'Open Sky CC',
  'Capital One CC Rizwan',
  'Lemfi',
  'Venmo Zain',
  'CashApp Zain',
  'Hiqain BAHL',
  'Rizwan Pocket $',
  'Rizwan Personal BAHL',
  'Rizwan Charles Schwab',
  'Rizwan Lemfi',
];

const COMPANIES = [
  'DesignSpartans',
  'USLogo&Web',
  'HiQain',
  'NextRoute',
  'Upwork',
  'Guru',
  'Rizwan Raza',
];

const PLATFORMS = [
  'VistaPrint',
  'Digital Ocean',
  'Google Work Space',
  'Google Ads',
  'Namecheap',
  'Sinch Mailjet (Email Marketing Tool)',
  'Dialpad',
  'Open AI (API Key Purchase)',
  'Upwork',
  'Artlist (AI Image Creator)',
  'Contabo',
  '24HourWristbands',
  'Discord (DHL Duty Payment)',
  'Hostinger',
  "Facbook (Meta Ad's)",
  'Bulk Texter Pro (Texting Tool)',
  'Digital Ocean (Hosting (Monthly Charges))',
  'Envato (Website Theme Purchase)',
  'Express VPN (VPN Purchase)',
  'Lycatel (Rizwan USA Phone Number re-charge)',
  'Webshare (Purchase Proxy IP)',
  'ScalaHosting Scala VPS Hosting Yearly)',
  'Database Mart (New RDP Purchase)',
  'Print84Less',
  'D7 Lead Finder',
];

type OptionField = 'platform' | 'payment_method' | 'company';

const DEFAULT_OPTIONS: Record<OptionField, string[]> = {
  platform: PLATFORMS,
  payment_method: PAYMENT_METHODS,
  company: COMPANIES,
};

const toNumber = (value: unknown) => {
  const number = Number(value);
  return Number.isFinite(number) ? number : 0;
};

const createEmptyRow = (): GridCashFlow => ({
  id: -1,
  entry_date: '',
  debit: 0,
  credit: 0,
  notes: '',
  platform: '',
  payment_method: '',
  company: '',
  usd: 0,
  rate: 0,
  balance: 0,
  pkr: 0,
  __isDraft: true,
});

const sortKey = (row: CashFlow) => row.entry_date || (row.created_at ?? '').slice(0, 10) || '9999-12-31';

// Ledger order (oldest first). Balance runs on from the row above (+ credit - debit) unless a value
// was typed in, and the rows below carry on from that typed value. PKR is USD x Rate unless typed in.
const withDerivedValues = (rows: CashFlow[]): GridCashFlow[] => {
  const sorted = [...rows].sort((a, b) => sortKey(a).localeCompare(sortKey(b)) || a.id - b.id);
  let balance = 0;
  return sorted.map((row) => {
    balance = row.balance ?? balance + toNumber(row.credit) - toNumber(row.debit);
    return { ...row, balance, pkr: row.pkr ?? toNumber(row.usd) * toNumber(row.rate) };
  });
};

// Empty cell -> null, so clearing Balance or PKR goes back to the calculated value.
const optionalNumberParser = (params: ValueParserParams) => {
  const text = String(params.newValue ?? '').replace(/,/g, '').trim();
  if (text === '') return null;
  const value = Number(text);
  return Number.isNaN(value) ? params.oldValue : value;
};

const formatAmount = (params: ValueFormatterParams) => {
  if (params.node?.rowPinned === 'bottom' && !params.value) return '';
  return toNumber(params.value).toLocaleString(undefined, { minimumFractionDigits: 2, maximumFractionDigits: 2 });
};

const numberParser = (params: ValueParserParams) => {
  const value = Number(String(params.newValue ?? '').replace(/,/g, ''));
  return Number.isNaN(value) ? params.oldValue : value;
};

export default function CashFlowPage() {
  const [rows, setRows] = useState<CashFlow[]>([]);
  const [loading, setLoading] = useState(true);
  const [searchText, setSearchText] = useState('');
  const [draftRow, setDraftRow] = useState<GridCashFlow>(createEmptyRow);
  const [pendingDeleteId, setPendingDeleteId] = useState<number | null>(null);
  const [deleteLoading, setDeleteLoading] = useState(false);

  const fetchData = useCallback(async () => {
    setLoading(true);
    try {
      const response = await apiClient.get('/cash-flows');
      setRows(Array.isArray(response.data) ? response.data : []);
    } catch (error) {
      console.error('Failed to fetch cash flow:', error);
    } finally {
      setLoading(false);
    }
  }, []);

  useEffect(() => {
    fetchData();
  }, [fetchData]);

  const rowData = useMemo(() => withDerivedValues(rows), [rows]);
  const rowsRef = useRef(rows);
  rowsRef.current = rows;
  const pinnedBottomRowData = useMemo(() => [draftRow], [draftRow]);

  // Built-in dropdown options plus the ones admins added with the + button (saved on the server).
  const optionsRef = useRef<Record<OptionField, string[]>>({ ...DEFAULT_OPTIONS });

  useEffect(() => {
    apiClient.get('/cash-flows/options').then((response) => {
      for (const field of Object.keys(DEFAULT_OPTIONS) as OptionField[]) {
        const added: string[] = Array.isArray(response.data?.[field]) ? response.data[field] : [];
        optionsRef.current[field] = [...new Set([...DEFAULT_OPTIONS[field], ...added])];
      }
    }).catch((error) => console.error('Failed to fetch options:', error));
  }, []);

  const addOption = useCallback(async (field: OptionField, value: string) => {
    await apiClient.post('/cash-flows/options', { field, value });
    if (!optionsRef.current[field].includes(value)) {
      optionsRef.current[field] = [...optionsRef.current[field], value];
    }
  }, []);

  const deleteRow = useCallback(async () => {
    if (pendingDeleteId == null) return;
    setDeleteLoading(true);
    try {
      await apiClient.delete(`/cash-flows/${pendingDeleteId}`);
      setRows((prev) => prev.filter((row) => row.id !== pendingDeleteId));
      setPendingDeleteId(null);
    } catch (error) {
      console.error('Delete failed:', error);
    } finally {
      setDeleteLoading(false);
    }
  }, [pendingDeleteId]);

  const columnDefs = useMemo<ColDef<GridCashFlow>[]>(() => {
    const amountColumn = (field: 'debit' | 'credit' | 'usd' | 'rate', headerName: string): ColDef<GridCashFlow> => ({
      field,
      headerName,
      minWidth: 90,
      editable: true,
      filter: 'agNumberColumnFilter',
      valueParser: numberParser,
      valueFormatter: formatAmount,
      cellStyle: { ...dividerStyle, textAlign: 'right' },
    });

    // A column picked from a list: the cell opens a searchable dropdown with a + button to add
    // new options, and the filter always lists every option, plus any older value not in the list.
    // Options are read from a ref at open time, so newly added ones show up without rebuilding columns.
    const selectColumn = (field: OptionField, headerName: string, minWidth: number): ColDef<GridCashFlow> => ({
      field,
      headerName,
      minWidth,
      editable: true,
      cellEditor: CashFlowSelectEditor,
      cellEditorPopup: true,
      cellEditorParams: (): CashFlowSelectEditorParams => ({
        options: optionsRef.current[field],
        onAddOption: (value) => addOption(field, value),
      }),
      // Let the dropdown handle arrows and Enter instead of the grid.
      suppressKeyboardEvent: (params) => params.editing && ['ArrowUp', 'ArrowDown', 'Enter'].includes(params.event.key),
      filter: 'agSetColumnFilter',
      filterParams: {
        values: (params: { success: (values: string[]) => void }) => {
          const options = optionsRef.current[field];
          const used = rowsRef.current.map((row) => row[field]).filter(Boolean);
          params.success([...options, ...new Set(used.filter((value) => !options.includes(value)))]);
        },
        refreshValuesOnOpen: true,
      },
    });

    const columns: ColDef<GridCashFlow>[] = [
      {
        field: 'entry_date',
        headerName: 'Date',
        minWidth: 100,
        editable: true,
        // Say outright that this column holds 'YYYY-MM-DD' strings. Otherwise the grid guesses from the
        // first row, and when that row has no date it guesses "text" and the date editor crashes the page.
        cellDataType: 'dateString',
        filter: 'agDateColumnFilter',
        cellEditor: 'agDateStringCellEditor',
        valueFormatter: (params) => formatDateDisplay(params.value),
      },
      amountColumn('debit', 'Debit'),
      amountColumn('credit', 'Credit'),
      {
        field: 'balance',
        headerName: 'Balance',
        minWidth: 100,
        editable: true,
        valueParser: optionalNumberParser,
        filter: 'agNumberColumnFilter',
        valueFormatter: formatAmount,
        cellStyle: { ...dividerStyle, textAlign: 'right', fontWeight: 600 },
      },
      { field: 'notes', headerName: 'Notes', minWidth: 220, flex: 2, editable: true, filter: true },
      selectColumn('platform', 'Platform', 160),
      selectColumn('payment_method', 'Payment Method', 150),
      selectColumn('company', 'Company', 130),
      amountColumn('usd', 'USD'),
      amountColumn('rate', 'Rate'),
      {
        field: 'pkr',
        headerName: 'PKR',
        minWidth: 110,
        editable: true,
        valueParser: optionalNumberParser,
        filter: 'agNumberColumnFilter',
        valueFormatter: formatAmount,
        cellStyle: { ...dividerStyle, textAlign: 'right' },
      },
      {
        colId: 'actions',
        headerName: '',
        width: 48,
        pinned: 'right',
        cellRenderer: (params: ICellRendererParams<GridCashFlow>) => (
          params.node.rowPinned === 'bottom' || !params.data ? null : (
            <button
              onClick={() => setPendingDeleteId(params.data!.id)}
              className="p-1 hover:bg-rose-500/20 text-rose-500 rounded transition-colors mt-1"
              aria-label="Delete entry"
            >
              <Trash2 size={16} />
            </button>
          )
        ),
      },
    ];

    return columns.map((column) => ({
      cellStyle: dividerStyle,
      headerStyle: dividerStyle,
      ...column,
    }));
  }, []);

  // Column widths and order are saved in the browser on every change, like the other tabs.
  const layoutStorageKey = `crm:admin-cash-flow:company:${getSelectedCompanyId()}`;
  const [columnOrder, setColumnOrder] = useState<string[]>([]);
  const [columnWidths, setColumnWidths] = useState<Record<string, number>>({});
  const [layoutReady, setLayoutReady] = useState(false);

  useEffect(() => {
    const stored = loadColumnLayout(layoutStorageKey);
    setColumnOrder(mergeOrderedIds(columnDefs.map(getColumnVisibilityId), stored?.order));
    setColumnWidths(stored?.widths ?? {});
    setLayoutReady(true);
  }, [columnDefs, layoutStorageKey]);

  useEffect(() => {
    if (!layoutReady || columnOrder.length === 0) return;
    saveColumnLayout(layoutStorageKey, { order: columnOrder, visible: columnOrder, widths: columnWidths });
  }, [columnOrder, columnWidths, layoutReady, layoutStorageKey]);

  const displayedColumnDefs = useMemo(() => {
    const byId = new Map(columnDefs.map((column) => [getColumnVisibilityId(column), column]));
    return mergeOrderedIds([...byId.keys()], columnOrder).map((id) => {
      const column = byId.get(id)!;
      const savedWidth = columnWidths[id];
      return savedWidth ? { ...column, width: savedWidth, flex: undefined } : column;
    });
  }, [columnDefs, columnOrder, columnWidths]);

  const onCellValueChanged = useCallback(async (event: CellValueChangedEvent<GridCashFlow>) => {
    const { data, colDef, newValue, node } = event;
    const field = colDef.field as keyof CashFlow | undefined;
    if (!field || !data) return;

    // Typing in the bottom row creates a new entry.
    if (node.rowPinned === 'bottom') {
      const nextDraft = { ...draftRow, [field]: newValue };
      const hasValue = !(newValue == null || newValue === '' || newValue === 0);
      if (!hasValue) {
        setDraftRow(nextDraft);
        return;
      }

      setDraftRow(createEmptyRow());
      try {
        const { id: _id, __isDraft: _draft, ...payload } = nextDraft;
        // A Balance or PKR left at 0 in the new row means "calculate it", like a blank cell.
        const response = await apiClient.post('/cash-flows', {
          ...payload,
          balance: payload.balance || null,
          pkr: payload.pkr || null,
        });
        setRows((prev) => [...prev, response.data as CashFlow]);
      } catch (error) {
        console.error('Create failed:', error);
        setDraftRow(nextDraft);
      }
      return;
    }

    setRows((prev) => prev.map((row) => (row.id === data.id ? { ...row, [field]: newValue } : row)));
    try {
      await apiClient.put(`/cash-flows/${data.id}`, { [field]: newValue });
    } catch (error) {
      console.error('Update failed:', error);
      fetchData();
    }
  }, [draftRow, fetchData]);

  const getRowStyle = useCallback((params: RowClassParams<GridCashFlow>) => (
    params.node.rowPinned === 'bottom' ? { backgroundColor: 'rgba(255, 255, 255, 0.35)' } : undefined
  ), []);

  return (
    <div className="p-2 h-full flex flex-col space-y-4 animate-in fade-in duration-500">
      <ConfirmDialog
        open={pendingDeleteId != null}
        title="Delete entry?"
        message="This will remove the cash flow entry permanently. You can't undo this action."
        confirmLabel="Delete Entry"
        onConfirm={deleteRow}
        onCancel={() => !deleteLoading && setPendingDeleteId(null)}
        loading={deleteLoading}
      />

      <div className="flex flex-col gap-4 md:flex-row md:items-center md:justify-between">
        <h2 className="text-2xl font-bold text-slate-700 tracking-tight whitespace-nowrap">Cash Flow</h2>
        <div className="relative group">
          <Search className="absolute left-3 top-1/2 -translate-y-1/2 text-slate-500 group-focus-within:text-indigo-600 transition-colors" size={18} />
          <input
            type="text"
            placeholder="Search cash flow..."
            className="bg-white border border-slate-300 pl-10 pr-4 py-2 rounded-md text-sm text-slate-700 focus:outline-none focus:ring-2 focus:ring-indigo-500 w-56 shadow-sm transition-all"
            value={searchText}
            onChange={(e) => setSearchText(e.target.value)}
          />
        </div>
      </div>

      <div className="flex-1 bg-white/40 backdrop-blur-[20px] border border-white/30 rounded-2xl shadow-xl overflow-hidden min-h-[400px] relative">
        {loading && (
          <div className="absolute inset-0 z-50 bg-white/10 backdrop-blur-[1px] flex items-center justify-center">
            <Loader2 className="animate-spin text-indigo-600" size={32} />
          </div>
        )}
        <AgGridReact<GridCashFlow>
          theme={gridTheme}
          rowData={rowData}
          getRowId={(params) => String(params.data.id)}
          pinnedBottomRowData={pinnedBottomRowData}
          columnDefs={layoutReady ? displayedColumnDefs : []}
          onColumnMoved={(event: ColumnMovedEvent) => {
            if (!event.finished) return;
            setColumnOrder(event.api.getAllDisplayedColumns().map((column) => column.getColId()));
          }}
          onColumnResized={(event: ColumnResizedEvent) => {
            if (!event.finished) return;
            const nextWidths = event.api.getColumns()?.reduce<Record<string, number>>((acc, column) => {
              acc[column.getColId()] = column.getActualWidth();
              return acc;
            }, {});
            if (nextWidths) setColumnWidths(nextWidths);
          }}
          undoRedoCellEditing={true}
          undoRedoCellEditingLimit={20}
          cellSelection={{ suppressMultiRanges: true }}
          onCellValueChanged={onCellValueChanged}
          onCellKeyDown={(event) => {
            void handleGridCellCopy(event);
          }}
          getRowStyle={getRowStyle}
          quickFilterText={searchText}
          defaultColDef={{
            sortable: false,
            filter: false,
            resizable: true,
            suppressHeaderMenuButton: true,
            minWidth: 56,
          }}
          rowHeight={28}
          headerHeight={34}
          animateRows={true}
        />
      </div>
    </div>
  );
}

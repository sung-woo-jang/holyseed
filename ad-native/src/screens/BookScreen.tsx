import { useEffect, useMemo, useState } from 'react';
import { Pressable, RefreshControl, ScrollView, StyleSheet, Text, View } from 'react-native';
import { SafeAreaView } from 'react-native-safe-area-context';
import type { NativeStackScreenProps } from '@react-navigation/native-stack';
import type { BookStackParamList } from '../navigation/types';
import Border from '../components/ui/Border';
import ListRow from '../components/ui/ListRow';
import Switch from '../components/ui/Switch';
import { useHouseholdData, type HouseholdRecurring, type HouseholdTransaction } from '../queries/useHouseholdData';
import { useTheme } from '../lib/theme';
import { useAuthStore } from '../stores/auth.store';
import { krw } from '../lib/format';
import { TE } from '../lib/toss-emoji';
import { resolveCategoryVisual, resolveRootCategoryId } from '../lib/category-meta';
import type { CostType } from '../types/api';
import CategoryIcon from '../components/common/CategoryIcon';
import { Icon } from '../components/common/Icon';
import WorkCalendar, { type CalLog } from '../components/WorkCalendar';
import Segmented from '../components/common/Segmented';
import AddRecurringSheet from '../components/sheets/AddRecurringSheet';
import PickerOverlay from '../components/sheets/PickerOverlay';
import EmptyState from '../components/common/EmptyState';
import ActionSheet from '../components/common/ActionSheet';
import ConfirmDialog from '../components/common/ConfirmDialog';
import AppToast from '../components/common/AppToast';
import { useToggleRecurring, useDeleteRecurring, useDeleteTx } from '../queries/mutations';
import { todayLocal, toLocalDateString } from '../lib/date';

function todayMonth(): string {
  return todayLocal().slice(0, 7);
}
const pad = (n: number) => String(n).padStart(2, '0');
const WEEKDAY_NAMES = ['일', '월', '화', '수', '목', '금', '토'];

type SortKey = 'dateDesc' | 'dateAsc' | 'createdDesc' | 'createdAsc' | 'amtDesc' | 'amtAsc' | 'category';

const SORT_OPTIONS: { key: SortKey; section: string; label: string; desc: string; short: string }[] = [
  { key: 'dateDesc', section: '날짜', label: '최신순', desc: '날짜별로 묶어서 보여줘요 (기본)', short: '최신순' },
  { key: 'dateAsc', section: '날짜', label: '오래된순', desc: '1일부터 위로', short: '오래된순' },
  { key: 'createdDesc', section: '등록', label: '최근 등록순', desc: '입력한 날짜별로 묶어요. 늦게 입력한 거래 찾을 때', short: '최근 등록순' },
  { key: 'createdAsc', section: '등록', label: '오래된 등록순', desc: '먼저 입력한 거래부터', short: '오래된 등록순' },
  { key: 'amtDesc', section: '금액', label: '큰 금액순', desc: '날짜 묶음 없이 금액 큰 것부터', short: '금액 큰순' },
  { key: 'amtAsc', section: '금액', label: '작은 금액순', desc: '날짜 묶음 없이 금액 작은 것부터', short: '금액 작은순' },
  { key: 'category', section: '묶음', label: '카테고리별', desc: '카테고리로 묶고 합계 큰 순', short: '카테고리별' },
];

/** 거래가 등록된 날(로컬 YYYY-MM-DD) — 등록 시각이 없으면 거래일로 대신한다 */
function createdDayOf(t: HouseholdTransaction): string {
  if (!t.createdAt) return t.date;
  const d = new Date(t.createdAt);
  return Number.isNaN(d.getTime()) ? t.date : toLocalDateString(d);
}
const createdAtMs = (t: HouseholdTransaction) => (t.createdAt ? new Date(t.createdAt).getTime() || 0 : 0);

/** 리스트 보기의 한 묶음 — 날짜별/카테고리별 묶음이거나, 금액순일 때의 통짜 한 묶음 */
interface TxGroup {
  key: string;
  label: string;
  right?: string;
  dotColor?: string;
  txs: HouseholdTransaction[];
  /** 날짜 묶음이 아니면 각 줄에 날짜를 같이 보여준다 */
  showDate: boolean;
  /** 금액순일 때 줄 앞에 순번 표시 */
  ranked: boolean;
}

type DayItem = { kind: 'tx'; id: string; title: string; amount: number; type: 'INCOME' | 'EXPENSE'; category: string; categoryId: number | null; sub?: string };

type Props = NativeStackScreenProps<BookStackParamList, 'BookHome'>;

export default function BookScreen({ navigation, route }: Props) {
  const theme = useTheme();
  const data = useHouseholdData();
  const currentHousehold = useAuthStore((s) => s.currentHousehold);
  const isViewer = currentHousehold?.role === 'VIEWER';

  const [month, setMonth] = useState(todayMonth());
  const [selectedDate, setSelectedDate] = useState<string | undefined>(undefined);
  const [viewMode, setViewMode] = useState<'calendar' | 'list'>('calendar');
  const [typeFilter, setTypeFilter] = useState<'all' | 'INCOME' | 'EXPENSE'>('all');
  const [catFilter, setCatFilter] = useState<Set<string>>(new Set());
  const [costFilter, setCostFilter] = useState<Set<CostType>>(new Set());
  const [filterSheetOpen, setFilterSheetOpen] = useState(false);
  const [sortKey, setSortKey] = useState<SortKey>('dateDesc');
  const [sortSheetOpen, setSortSheetOpen] = useState(false);
  const [recOpen, setRecOpen] = useState(false);

  const [actionTx, setActionTx] = useState<HouseholdTransaction | null>(null);
  const [deleteTxState, setDeleteTxState] = useState<HouseholdTransaction | null>(null);
  const [addRecVisible, setAddRecVisible] = useState(false);
  const [editRec, setEditRec] = useState<HouseholdRecurring | null>(null);
  const [actionRec, setActionRec] = useState<HouseholdRecurring | null>(null);
  const [deleteRec, setDeleteRec] = useState<HouseholdRecurring | null>(null);
  const [addPicker, setAddPicker] = useState(false);
  const [toast, setToast] = useState('');
  const [refreshing, setRefreshing] = useState(false);

  const toggleRecurring = useToggleRecurring();
  const deleteRecurring = useDeleteRecurring();
  const deleteTx = useDeleteTx();

  useEffect(() => {
    if (!route.params?.savedMode) return;
    const label = { create: '거래를 저장했어요', edit: '거래를 수정했어요', delete: '거래를 삭제했어요' }[route.params.savedMode];
    setToast(label);
    // 날짜를 다른 달로 바꿔 저장했다면 그 달로 따라가서 방금 저장한 거래가 사라진 것처럼 보이지 않게 한다
    const savedDate = route.params.savedDate;
    if (savedDate && route.params.savedMode !== 'delete') {
      setMonth(savedDate.slice(0, 7));
      setSelectedDate(savedDate);
      setTypeFilter('all');
      setCatFilter(new Set());
      setCostFilter(new Set());
    }
    navigation.setParams({ savedMode: undefined, savedAt: undefined, savedDate: undefined });
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [route.params?.savedAt]);

  async function onRefresh() {
    setRefreshing(true);
    try {
      await data.refetch();
    } finally {
      setRefreshing(false);
    }
  }

  function handleTxAction(value: string) {
    const t = actionTx;
    setActionTx(null);
    if (!t) return;
    if (value === 'edit') {
      navigation.navigate('TransactionEdit', { mode: 'edit', txId: t.id, returnTo: 'BookHome' });
    } else if (value === 'delete') setDeleteTxState(t);
  }
  async function confirmDeleteTx() {
    if (!deleteTxState) return;
    try {
      await deleteTx.mutateAsync(Number(deleteTxState.id));
      setToast('거래를 삭제했어요');
    } catch {
      setToast('삭제에 실패했어요');
    } finally {
      setDeleteTxState(null);
    }
  }

  const monthTx = useMemo(() => data.transactions.filter((t) => t.date.startsWith(month)), [data.transactions, month]);

  function rootCategoryName(t: HouseholdTransaction): string {
    const rootId = resolveRootCategoryId(t.categoryId, data.categories);
    const rootCat = rootId != null ? data.categories.find((c) => c.id === rootId) : undefined;
    return rootCat?.name ?? t.category;
  }

  /** 이름만 있는 집계 데이터(catFilter/catBreakdown/monthCats)용 — 실제 카테고리를 찾아 진짜 icon/color를 쓰고, 없을 때만 이름 기반 폴백 */
  function catVisual(name: string): { icon: string; color: string } {
    const found = data.categories.find((c) => c.name === name && !c.parentId);
    return resolveCategoryVisual(found?.id ?? null, name, data.categories);
  }

  const monthCats = useMemo(
    () => [...new Set((typeFilter === 'all' ? monthTx : monthTx.filter((t) => t.type === typeFilter)).map((t) => rootCategoryName(t)))],
    [monthTx, typeFilter, data.categories],
  );

  function handleTypeFilter(v: 'all' | 'INCOME' | 'EXPENSE') {
    setTypeFilter(v);
    const scopedCats = new Set((v === 'all' ? monthTx : monthTx.filter((t) => t.type === v)).map((t) => rootCategoryName(t)));
    setCatFilter((prev) => new Set([...prev].filter((c) => scopedCats.has(c))));
    if (v === 'INCOME') setCostFilter(new Set());
  }

  function toggleCostFilter(c: CostType) {
    setCostFilter((prev) => {
      const next = new Set(prev);
      if (next.has(c)) next.delete(c);
      else next.add(c);
      return next;
    });
  }

  const filteredTx = useMemo(
    () =>
      monthTx.filter((t) => {
        if (typeFilter !== 'all' && t.type !== typeFilter) return false;
        if (catFilter.size > 0 && !catFilter.has(rootCategoryName(t))) return false;
        if (costFilter.size > 0 && (!t.costType || !costFilter.has(t.costType))) return false;
        return true;
      }),
    [monthTx, typeFilter, catFilter, costFilter, data.categories],
  );

  const recurring = data.recurring;
  const [y, m] = month.split('-').map(Number);

  function shiftMonth(delta: number) {
    const yy = y ?? new Date().getFullYear();
    const mm = m ?? 1;
    const d = new Date(yy, mm - 1 + delta, 1);
    setMonth(`${d.getFullYear()}-${pad(d.getMonth() + 1)}`);
    setSelectedDate(undefined);
    setTypeFilter('all');
    setCatFilter(new Set());
    setCostFilter(new Set());
  }
  const monthLabel = `${Number(month.slice(5))}월 (${month.slice(0, 4)})`;

  const monthIncome = monthTx.filter((t) => t.type === 'INCOME').reduce((s, t) => s + t.amount, 0);
  const monthExpense = monthTx.filter((t) => t.type === 'EXPENSE').reduce((s, t) => s + t.amount, 0);
  // 이번 달에 아직 오지 않은 예정 지출(미리 생성된 정기 항목)이 합계에 섞여 있으면 따로 알려준다
  const upcomingExpense = monthTx.filter((t) => t.type === 'EXPENSE' && t.date > todayLocal()).reduce((s, t) => s + t.amount, 0);

  const hasActiveFilter = typeFilter !== 'all' || catFilter.size > 0 || costFilter.size > 0;
  const filteredIncome = filteredTx.filter((t) => t.type === 'INCOME').reduce((s, t) => s + t.amount, 0);
  const filteredExpense = filteredTx.filter((t) => t.type === 'EXPENSE').reduce((s, t) => s + t.amount, 0);
  const activeFilterLabel = [
    typeFilter !== 'all' ? (typeFilter === 'INCOME' ? '수입' : '지출') : null,
    ...[...costFilter].map((c) => (c === 'FIXED' ? '고정비' : '변동비')),
    ...[...catFilter],
  ]
    .filter((v): v is string => Boolean(v))
    .join(', ');

  const catBreakdownDrilled = catFilter.size > 0;
  const catBreakdown = useMemo(() => {
    const sums = new Map<string, number>();
    for (const t of filteredTx) {
      if (t.type !== 'EXPENSE') continue;
      const key = catBreakdownDrilled ? t.category : rootCategoryName(t);
      sums.set(key, (sums.get(key) ?? 0) + t.amount);
    }
    return [...sums.entries()].sort((a, b) => b[1] - a[1]).slice(0, 5);
  }, [filteredTx, catBreakdownDrilled, data.categories]);

  const txGroups = useMemo<TxGroup[]>(() => {
    if (sortKey === 'amtDesc' || sortKey === 'amtAsc') {
      if (filteredTx.length === 0) return [];
      // 금액이 같으면 최근 날짜가 먼저
      const sorted = [...filteredTx].sort((a, b) => (sortKey === 'amtDesc' ? b.amount - a.amount : a.amount - b.amount) || b.date.localeCompare(a.date));
      return [{ key: 'amount', label: `${sorted.length}건 · ${sortKey === 'amtDesc' ? '큰 금액부터' : '작은 금액부터'}`, txs: sorted, showDate: true, ranked: true }];
    }

    if (sortKey === 'category') {
      const map = new Map<string, HouseholdTransaction[]>();
      for (const t of filteredTx) {
        const name = rootCategoryName(t);
        const arr = map.get(name) ?? [];
        arr.push(t);
        map.set(name, arr);
      }
      const total = (txs: HouseholdTransaction[]) => txs.reduce((s, t) => s + t.amount, 0);
      return [...map.entries()]
        .sort((a, b) => total(b[1]) - total(a[1]))
        .map(([name, txs]) => {
          const net = txs.reduce((s, t) => s + (t.type === 'INCOME' ? t.amount : -t.amount), 0);
          return {
            key: `cat-${name}`,
            label: `${name} · ${txs.length}건`,
            right: `${net >= 0 ? '+' : '-'}${krw(Math.abs(net))}`,
            dotColor: catVisual(name).color,
            txs: [...txs].sort((a, b) => b.date.localeCompare(a.date)),
            showDate: true,
            ranked: false,
          };
        });
    }

    if (sortKey === 'createdDesc' || sortKey === 'createdAsc') {
      const desc = sortKey === 'createdDesc';
      const byDay = new Map<string, HouseholdTransaction[]>();
      for (const t of filteredTx) {
        const day = createdDayOf(t);
        const arr = byDay.get(day) ?? [];
        arr.push(t);
        byDay.set(day, arr);
      }
      return [...byDay.entries()]
        .sort((a, b) => (desc ? b[0].localeCompare(a[0]) : a[0].localeCompare(b[0])))
        .map(([day, txs]) => ({
          key: `created-${day}`,
          label: `${Number(day.slice(5, 7))}월 ${Number(day.slice(8, 10))}일 등록`,
          right: `${txs.length}건`,
          // 같은 날 등록한 것끼리는 입력한 시각 순
          txs: [...txs].sort((a, b) => (desc ? createdAtMs(b) - createdAtMs(a) : createdAtMs(a) - createdAtMs(b))),
          showDate: true,
          ranked: false,
        }));
    }

    const map = new Map<string, HouseholdTransaction[]>();
    for (const t of filteredTx) {
      const arr = map.get(t.date) ?? [];
      arr.push(t);
      map.set(t.date, arr);
    }
    return [...map.entries()]
      .sort((a, b) => (sortKey === 'dateAsc' ? a[0].localeCompare(b[0]) : b[0].localeCompare(a[0])))
      .map(([date, txs]) => {
        const dayExp = txs.filter((t) => t.type === 'EXPENSE').reduce((s, t) => s + t.amount, 0);
        return {
          key: date,
          label: `${Number(date.slice(5, 7))}월 ${Number(date.slice(8, 10))}일`,
          right: dayExp > 0 ? `-${krw(dayExp)}` : undefined,
          txs,
          showDate: false,
          ranked: false,
        };
      });
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [filteredTx, sortKey, data.categories]);

  const calLogs: CalLog[] = useMemo(
    () => filteredTx.map((t) => ({ id: `t${t.id}`, date: t.date, colorLabel: resolveCategoryVisual(t.categoryId, t.category, data.categories).color, settled: true })),
    [filteredTx, data.categories],
  );

  const dayItems: DayItem[] = useMemo(() => {
    if (!selectedDate) return [];
    return filteredTx
      .filter((t) => t.date === selectedDate)
      .map((t) => {
        const from = data.assets.find((a) => a.id === t.from);
        return { kind: 'tx' as const, id: t.id, title: t.title, amount: t.amount, type: t.type === 'INCOME' ? ('INCOME' as const) : ('EXPENSE' as const), category: t.category, categoryId: t.categoryId, sub: from ? from.name : undefined };
      });
  }, [selectedDate, filteredTx, data.assets]);

  const incomeRec = recurring.filter((r) => r.type === 'INCOME');
  const expenseRec = recurring.filter((r) => r.type !== 'INCOME');
  const totalRecIncome = incomeRec.filter((r) => r.active).reduce((s, r) => s + r.amount, 0);
  const totalRecExpense = expenseRec.filter((r) => r.active).reduce((s, r) => s + r.amount, 0);

  function handleSelectDay(date: string) {
    setSelectedDate((cur) => (cur === date ? undefined : date));
  }

  function toggleCatFilter(cat: string) {
    setCatFilter((prev) => {
      const next = new Set(prev);
      if (next.has(cat)) next.delete(cat);
      else next.add(cat);
      return next;
    });
  }
  function resetFilters() {
    setTypeFilter('all');
    setCatFilter(new Set());
    setCostFilter(new Set());
  }

  // 날짜를 안 골랐으면: 이번 달을 보는 중엔 오늘, 다른 달을 보는 중엔 그 달 1일 (지난달을 보다가 추가해도 오늘로 들어가지 않게)
  function openAddForDay() {
    // 달력에서 고른 날짜가 있어도 목록 보기에서는 그 날짜가 안 보이므로 쓰지 않는다(숨은 상태로 날짜가 정해지는 것 방지)
    if (viewMode === 'list') setSelectedDate(todayLocal().startsWith(month) ? todayLocal() : `${month}-01`);
    else if (!selectedDate) setSelectedDate(todayLocal().startsWith(month) ? todayLocal() : `${month}-01`);
    setAddPicker(true);
  }
  function handleAddPick(value: string) {
    setAddPicker(false);
    if (value === 'tx') navigation.navigate('TransactionEdit', { mode: 'add', date: selectedDate, returnTo: 'BookHome' });
    else if (value === 'rec') setAddRecVisible(true);
  }

  function handleRecAction(value: string) {
    const r = actionRec;
    setActionRec(null);
    if (!r) return;
    if (value === 'edit') {
      setEditRec(r);
      setAddRecVisible(true);
    } else if (value === 'delete') setDeleteRec(r);
  }
  async function confirmDeleteRec() {
    if (!deleteRec) return;
    try {
      await deleteRecurring.mutateAsync(Number(deleteRec.id));
      setToast('정기 항목을 삭제했어요');
    } catch {
      setToast('삭제에 실패했어요');
    } finally {
      setDeleteRec(null);
    }
  }

  const selectedLabel = selectedDate ? `${Number(selectedDate.slice(5, 7))}월 ${Number(selectedDate.slice(8, 10))}일` : '';

  function renderTxRow(tx: HouseholdTransaction, i: number, total: number, opts?: { showDate?: boolean; rank?: number; dateSuffix?: string }) {
    const isInc = tx.type === 'INCOME';
    const visual = resolveCategoryVisual(tx.categoryId, tx.category, data.categories);
    const canEdit = !isViewer;
    const sub = opts?.showDate ? `${Number(tx.date.slice(5, 7))}월 ${Number(tx.date.slice(8, 10))}일${opts.dateSuffix ?? ''} · ${tx.category}` : tx.category;
    const icon = (
      <View style={[styles.itemIcon, { backgroundColor: theme.bg }]}>
        <CategoryIcon icon={visual.icon} size={18} />
      </View>
    );
    return (
      <View key={tx.id}>
        <ListRow
          left={
            opts?.rank != null ? (
              <View style={styles.rankLeft}>
                <Text style={[styles.rankNum, { color: theme.textMuted }]}>{opts.rank}</Text>
                {icon}
              </View>
            ) : (
              icon
            )
          }
          contents={
            <View>
              <Text style={{ color: theme.text, fontSize: 14, fontWeight: '600' }}>{tx.title}</Text>
              <Text style={{ color: theme.textMuted, fontSize: 11 }}>{sub}</Text>
            </View>
          }
          right={
            <View style={styles.recRight}>
              <Text style={{ color: isInc ? theme.brand : theme.text, fontSize: 14, fontWeight: '700' }}>
                {isInc ? '+' : '-'}
                {krw(tx.amount)}
              </Text>
              {canEdit && (
                <Pressable hitSlop={8} onPress={() => setActionTx(tx)}>
                  <Text style={{ color: theme.textMuted, fontSize: 18, fontWeight: '700' }}>⋯</Text>
                </Pressable>
              )}
            </View>
          }
          onPress={() => navigation.navigate('TransactionDetail', { id: tx.id })}
          verticalPadding="small"
        />
        {i < total - 1 && <Border type="full" />}
      </View>
    );
  }

  function renderDayItem(item: DayItem, i: number, total: number) {
    const isInc = item.type === 'INCOME';
    const visual = resolveCategoryVisual(item.categoryId, item.category, data.categories);
    const canEditTx = !isViewer;
    return (
      <View key={item.id}>
        <ListRow
          left={
            <View style={[styles.itemIcon, { backgroundColor: theme.bg }]}>
              <CategoryIcon icon={visual.icon} size={18} />
            </View>
          }
          contents={
            <View>
              <Text style={{ color: theme.text, fontSize: 14, fontWeight: '600' }}>{item.title}</Text>
              {item.sub ? <Text style={{ color: theme.textMuted, fontSize: 11 }}>{item.sub}</Text> : null}
            </View>
          }
          right={
            <View style={styles.recRight}>
              <Text style={{ color: isInc ? theme.brand : theme.text, fontSize: 14, fontWeight: '700' }}>
                {isInc ? '+' : '-'}
                {krw(item.amount)}
              </Text>
              {canEditTx && (
                <Pressable
                  hitSlop={8}
                  onPress={() => {
                    const tx = data.transactions.find((t) => t.id === item.id);
                    if (tx) setActionTx(tx);
                  }}
                >
                  <Text style={{ color: theme.textMuted, fontSize: 18, fontWeight: '700' }}>⋯</Text>
                </Pressable>
              )}
            </View>
          }
          onPress={() => navigation.navigate('TransactionDetail', { id: item.id })}
          verticalPadding="small"
        />
        {i < total - 1 && <Border type="full" />}
      </View>
    );
  }

  function renderRecRow(r: HouseholdRecurring, i: number, total: number) {
    const visual = resolveCategoryVisual(r.categoryId, r.category, data.categories);
    const isInc = r.type === 'INCOME';
    return (
      <View key={r.id}>
        <ListRow
          left={
            <View style={[styles.itemIcon, { backgroundColor: theme.bg }]}>
              <CategoryIcon icon={visual.icon} size={22} />
            </View>
          }
          contents={
            <View>
              <Text style={{ color: theme.text, fontSize: 14, fontWeight: '600' }}>{r.title}</Text>
              <Text style={{ color: theme.textMuted, fontSize: 11 }}>
                {r.frequency === 'WEEKLY' ? `매주 ${WEEKDAY_NAMES[r.dayOfWeek ?? 0]}요일` : `매월 ${r.dayOfMonth}일`}
                {r.endDate ? ` · ~${r.endDate.slice(0, 7)}` : ''}
              </Text>
            </View>
          }
          right={
            <View style={styles.recRight}>
              <Text style={{ color: isInc ? theme.brand : theme.text, fontSize: 14, fontWeight: '700' }}>
                {isInc ? '+' : '-'}
                {krw(r.amount)}
              </Text>
              {!isViewer ? (
                <>
                  <Switch checked={r.active} onCheckedChange={() => toggleRecurring.mutate(Number(r.id), { onError: () => setToast('변경하지 못했어요. 다시 시도해 주세요') })} disabled={toggleRecurring.isPending} />
                  <Pressable hitSlop={8} onPress={() => setActionRec(r)}>
                    <Text style={{ color: theme.textMuted, fontSize: 18, fontWeight: '700' }}>⋯</Text>
                  </Pressable>
                </>
              ) : (
                <View style={[styles.toggleChip, { backgroundColor: r.active ? theme.brand : theme.bg }]}>
                  <Text style={{ color: r.active ? '#fff' : theme.textMuted, fontSize: 11, fontWeight: '700' }}>{r.active ? '활성' : '중지'}</Text>
                </View>
              )}
            </View>
          }
          verticalPadding="small"
        />
        {i < total - 1 && <Border type="full" />}
      </View>
    );
  }

  return (
    <SafeAreaView edges={['top']} style={[styles.root, { backgroundColor: theme.bg }]}>
      <ScrollView
        contentContainerStyle={styles.scroll}
        refreshControl={<RefreshControl refreshing={refreshing} onRefresh={onRefresh} tintColor={theme.brand} colors={[theme.brand]} />}
      >
        <View style={styles.monthNav}>
          <View style={styles.monthNavSpacer} />
          <View style={styles.monthNavCenter}>
            <Pressable style={[styles.monthBtn, { backgroundColor: theme.card, borderColor: theme.border }]} onPress={() => shiftMonth(-1)}>
              <Text style={{ color: theme.text, fontSize: 18 }}>‹</Text>
            </Pressable>
            <Text style={[styles.monthLabel, { color: theme.text }]}>{monthLabel}</Text>
            <Pressable style={[styles.monthBtn, { backgroundColor: theme.card, borderColor: theme.border }]} onPress={() => shiftMonth(1)}>
              <Text style={{ color: theme.text, fontSize: 18 }}>›</Text>
            </Pressable>
          </View>
          <Pressable style={[styles.catIconBtn, { backgroundColor: theme.brandSoft }]} onPress={() => navigation.navigate('Categories')}>
            {Icon.folder(theme.brand)}
          </Pressable>
        </View>

        <View style={styles.sectionPad}>
          {hasActiveFilter ? (
            <View style={[styles.summary, styles.summaryFiltered, { backgroundColor: theme.brandSoft, borderColor: theme.brand }]}>
              <View style={styles.summaryFilteredTop}>
                <Text style={{ color: theme.brand, fontSize: 11, fontWeight: '800' }}>필터 결과 · {filteredTx.length}건</Text>
                <Pressable onPress={resetFilters} hitSlop={8}>
                  <Text style={{ color: theme.textMuted, fontSize: 11.5, fontWeight: '700' }}>전체보기 ✕</Text>
                </Pressable>
              </View>
              <View style={styles.summaryFilteredAmounts}>
                {typeFilter !== 'EXPENSE' && (
                  <Text style={{ color: theme.brand, fontSize: 18, fontWeight: '800' }}>+{krw(filteredIncome)}</Text>
                )}
                {typeFilter !== 'EXPENSE' && typeFilter !== 'INCOME' && <Text style={{ color: theme.textMuted, fontSize: 13 }}>·</Text>}
                {typeFilter !== 'INCOME' && (
                  <Text style={{ color: theme.danger, fontSize: 18, fontWeight: '800' }}>-{krw(filteredExpense)}</Text>
                )}
              </View>
              {activeFilterLabel !== '' && (
                <Text style={{ color: theme.textMuted, fontSize: 12, marginTop: 2 }} numberOfLines={1}>
                  {activeFilterLabel}
                </Text>
              )}
            </View>
          ) : (
            <View style={[styles.summary, { backgroundColor: theme.brandSoft }]}>
              <View>
                <Text style={{ color: theme.textMuted, fontSize: 12 }}>수입</Text>
                <Text style={{ color: theme.brand, fontSize: 16, fontWeight: '800' }}>+{krw(monthIncome)}</Text>
              </View>
              <View style={{ alignItems: 'flex-end' }}>
                <Text style={{ color: theme.textMuted, fontSize: 12 }}>지출</Text>
                <Text style={{ color: theme.danger, fontSize: 16, fontWeight: '800' }}>-{krw(monthExpense)}</Text>
                {upcomingExpense > 0 && <Text style={{ color: theme.textMuted, fontSize: 10.5, marginTop: 1 }}>예정 {krw(upcomingExpense)} 포함</Text>}
              </View>
            </View>
          )}
        </View>

        {!isViewer && (
          <View style={styles.sectionPad}>
            <Pressable style={[styles.actionBtn, { backgroundColor: theme.brand }]} onPress={openAddForDay}>
              <Text style={styles.actionBtnText}>＋ 새 항목 등록</Text>
            </Pressable>
          </View>
        )}

        <View style={styles.sectionPad}>
          <Segmented options={['캘린더', '리스트']} value={viewMode === 'calendar' ? '캘린더' : '리스트'} onChange={(v) => setViewMode(v === '캘린더' ? 'calendar' : 'list')} small />
        </View>

        {viewMode === 'calendar' ? (
          <>
            <View style={[styles.calCard, { backgroundColor: theme.card, borderColor: theme.border }]}>
              <WorkCalendar month={month} logs={calLogs} selectedDate={selectedDate} onSelectDay={handleSelectDay} />
            </View>

            {selectedDate && (
              <View style={styles.sectionPad}>
                <View style={styles.dayHeader}>
                  <Text style={[styles.dayTitle, { color: theme.text }]}>{selectedLabel}</Text>
                  {!isViewer && (
                    <Pressable onPress={openAddForDay}>
                      <Text style={{ color: theme.brand, fontSize: 13, fontWeight: '700' }}>+ 등록</Text>
                    </Pressable>
                  )}
                </View>
                {dayItems.length === 0 ? (
                  <EmptyState compact iconCode={TE.ledger} title="이 날 기록이 없어요" desc={isViewer ? undefined : '+ 등록으로 추가해보세요'} />
                ) : (
                  <View style={[styles.dayCard, { backgroundColor: theme.card, borderColor: theme.border }]}>{dayItems.map((it, i) => renderDayItem(it, i, dayItems.length))}</View>
                )}
              </View>
            )}
          </>
        ) : (
          <>
            <View style={styles.sectionPad}>
              <View style={styles.chipRow}>
                <Pressable onPress={() => setFilterSheetOpen(true)} style={[styles.filterIconBtn, { backgroundColor: theme.card, borderColor: theme.border }]}>
                  <Text style={{ fontSize: 15, color: theme.textMuted }}>☰</Text>
                </Pressable>
                <Pressable
                  onPress={() => setSortSheetOpen(true)}
                  style={[styles.sortBtn, { backgroundColor: sortKey === 'dateDesc' ? theme.card : theme.brandSoft, borderColor: sortKey === 'dateDesc' ? theme.border : theme.brand }]}
                >
                  <Text style={{ fontSize: 13, color: sortKey === 'dateDesc' ? theme.textMuted : theme.brand }}>↕</Text>
                  <Text style={{ fontSize: 12.5, fontWeight: '700', color: sortKey === 'dateDesc' ? theme.text : theme.brand }}>
                    {SORT_OPTIONS.find((o) => o.key === sortKey)!.short}
                  </Text>
                </Pressable>
                {typeFilter !== 'all' && (
                  <Pressable onPress={() => handleTypeFilter('all')} style={[styles.tag, { backgroundColor: theme.brandSoft }]}>
                    <Text style={[styles.tagText, { color: theme.brand }]}>{typeFilter === 'INCOME' ? '수입' : '지출'}</Text>
                    <View style={[styles.tagX, { backgroundColor: theme.brand + '22' }]}>
                      <Text style={{ color: theme.brand, fontSize: 10, fontWeight: '800' }}>✕</Text>
                    </View>
                  </Pressable>
                )}
                {typeFilter !== 'INCOME' &&
                  [...costFilter].map((c) => (
                    <Pressable key={c} onPress={() => toggleCostFilter(c)} style={[styles.tag, { backgroundColor: theme.brandSoft }]}>
                      <Text style={[styles.tagText, { color: theme.brand }]}>{c === 'FIXED' ? '고정비' : '변동비'}</Text>
                      <View style={[styles.tagX, { backgroundColor: theme.brand + '22' }]}>
                        <Text style={{ color: theme.brand, fontSize: 10, fontWeight: '800' }}>✕</Text>
                      </View>
                    </Pressable>
                  ))}
                {[...catFilter].map((cat) => {
                  const def = catVisual(cat);
                  return (
                    <Pressable key={cat} onPress={() => toggleCatFilter(cat)} style={[styles.tag, { backgroundColor: theme.brandSoft }]}>
                      <View style={[styles.chipDot, { backgroundColor: def.color }]} />
                      <Text style={[styles.tagText, { color: theme.brand }]}>{cat}</Text>
                      <View style={[styles.tagX, { backgroundColor: theme.brand + '22' }]}>
                        <Text style={{ color: theme.brand, fontSize: 10, fontWeight: '800' }}>✕</Text>
                      </View>
                    </Pressable>
                  );
                })}
              </View>
            </View>

            {catBreakdown.length > 0 && (
              <View style={styles.sectionPad}>
                <View style={[styles.catCard, { backgroundColor: theme.card, borderColor: theme.border }]}>
                  <Text style={[styles.catCardTitle, { color: theme.text }]}>
                    {catBreakdownDrilled && catFilter.size === 1 ? `${[...catFilter][0]} 세부 지출` : '카테고리별 지출'}
                  </Text>
                  {catBreakdown.map(([cat, amt], i) => {
                    const def = catVisual(cat);
                    const max = catBreakdown[0]![1];
                    return (
                      <View key={cat} style={[styles.catBarRow, i === catBreakdown.length - 1 && { marginBottom: 0 }]}>
                        <Text style={[styles.catBarName, { color: theme.textMuted }]} numberOfLines={1}>
                          {cat}
                        </Text>
                        <View style={[styles.catBarTrack, { backgroundColor: theme.bg }]}>
                          <View style={[styles.catBarFill, { width: `${(amt / max) * 100}%`, backgroundColor: def.color }]} />
                        </View>
                        <Text style={[styles.catBarAmt, { color: theme.textMuted }]}>{krw(amt)}</Text>
                      </View>
                    );
                  })}
                </View>
              </View>
            )}

            <View style={styles.sectionPad}>
              {monthTx.length === 0 ? (
                <EmptyState compact iconCode={TE.ledger} title="이 달 거래가 없어요" desc={isViewer ? undefined : '위 버튼으로 추가해보세요'} />
              ) : txGroups.length === 0 ? (
                <View style={{ alignItems: 'center' }}>
                  <EmptyState compact iconCode={TE.ledger} title="조건에 맞는 거래가 없어요" />
                  <Pressable onPress={resetFilters} style={[styles.resetBtn, { borderColor: theme.brand }]}>
                    <Text style={{ color: theme.brand, fontSize: 12, fontWeight: '700' }}>필터 초기화</Text>
                  </Pressable>
                </View>
              ) : (
                txGroups.map((g) => (
                  <View key={g.key} style={{ marginBottom: 12 }}>
                    <View style={styles.dayHeader}>
                      <View style={styles.groupLabelRow}>
                        {g.dotColor && <View style={[styles.chipDot, { backgroundColor: g.dotColor }]} />}
                        <Text style={{ color: theme.textMuted, fontSize: 12, fontWeight: '700' }}>{g.label}</Text>
                      </View>
                      {g.right && <Text style={{ color: theme.textMuted, fontSize: 12 }}>{g.right}</Text>}
                    </View>
                    <View style={[styles.dayCard, { backgroundColor: theme.card, borderColor: theme.border }]}>
                      {g.txs.map((t, i) => renderTxRow(t, i, g.txs.length, { showDate: g.showDate, rank: g.ranked ? i + 1 : undefined, dateSuffix: sortKey === 'createdDesc' || sortKey === 'createdAsc' ? ' 거래' : undefined }))}
                    </View>
                  </View>
                ))
              )}
            </View>
          </>
        )}

        <View style={styles.sectionPad}>
          <Pressable style={[styles.recHeader, { backgroundColor: theme.card, borderColor: theme.border }]} onPress={() => setRecOpen((v) => !v)}>
            <View>
              <Text style={{ color: theme.text, fontSize: 14, fontWeight: '700' }}>정기 항목 관리</Text>
              <Text style={{ color: theme.textMuted, fontSize: 11, marginTop: 2 }}>
                수입 +{krw(totalRecIncome)} · 지출 -{krw(totalRecExpense)}
              </Text>
            </View>
            <Text style={{ color: theme.textMuted }}>{recOpen ? '▴' : '▾'}</Text>
          </Pressable>

          {recOpen && (
            <View style={{ marginTop: 8 }}>
              {recurring.length === 0 ? (
                <EmptyState compact iconCode={TE.repeat} title="등록된 정기 항목이 없어요" desc={isViewer ? undefined : '아래 버튼으로 추가해보세요'} />
              ) : (
                <>
                  {incomeRec.length > 0 && (
                    <>
                      <Text style={styles.recSectionTitle}>정기수입</Text>
                      <View style={[styles.dayCard, { backgroundColor: theme.card, borderColor: theme.border }]}>{incomeRec.map((r, i) => renderRecRow(r, i, incomeRec.length))}</View>
                    </>
                  )}
                  {expenseRec.length > 0 && (
                    <>
                      <Text style={[styles.recSectionTitle, { color: theme.textMuted }]}>정기지출</Text>
                      <View style={[styles.dayCard, { backgroundColor: theme.card, borderColor: theme.border }]}>{expenseRec.map((r, i) => renderRecRow(r, i, expenseRec.length))}</View>
                    </>
                  )}
                </>
              )}
              {!isViewer && (
                <Pressable style={[styles.recAddBtn, { borderColor: theme.brand }]} onPress={() => setAddRecVisible(true)}>
                  <Text style={{ color: theme.brand, fontSize: 13, fontWeight: '700' }}>+ 정기 항목 추가</Text>
                </Pressable>
              )}
            </View>
          )}
        </View>
      </ScrollView>

      <ActionSheet
        visible={addPicker}
        title={`${selectedLabel || '오늘'} 등록`}
        items={[
          { iconCode: TE.ledger, label: '거래 (수입·지출)', value: 'tx' },
          { iconCode: TE.repeat, label: '정기 항목', value: 'rec' },
        ]}
        onSelect={handleAddPick}
        onClose={() => setAddPicker(false)}
        bodyPaddingTop={0}
        bodyPaddingHorizontal={0}
      />

      <AddRecurringSheet
        visible={addRecVisible}
        editRec={editRec ?? undefined}
        onClose={() => {
          setAddRecVisible(false);
          setEditRec(null);
        }}
        onSaved={(mode) => setToast(mode === 'edit' ? '정기 항목을 수정했어요' : '정기 항목을 저장했어요')}
      />

      <PickerOverlay visible={sortSheetOpen} title="정렬" onClose={() => setSortSheetOpen(false)}>
        <Text style={[styles.sortHint, { color: theme.textMuted }]}>{hasActiveFilter ? '걸어 둔 필터 안에서 정렬돼요' : '필터와 함께 적용돼요'}</Text>
        {SORT_OPTIONS.map((o, i) => {
          const active = sortKey === o.key;
          return (
            <View key={o.key}>
              {(i === 0 || SORT_OPTIONS[i - 1]!.section !== o.section) && <Text style={[styles.filterSectionLabel, styles.sortSection, { color: theme.textMuted }]}>{o.section}</Text>}
              <Pressable
                onPress={() => {
                  setSortKey(o.key);
                  setSortSheetOpen(false);
                }}
                style={styles.sortOption}
              >
                <View style={{ flex: 1 }}>
                  <Text style={{ color: active ? theme.brand : theme.text, fontSize: 14, fontWeight: '600' }}>{o.label}</Text>
                  <Text style={{ color: theme.textMuted, fontSize: 11.5 }}>{o.desc}</Text>
                </View>
                <View style={[styles.radio, { borderColor: active ? theme.brand : theme.border }]}>
                  {active && <View style={[styles.radioDot, { backgroundColor: theme.brand }]} />}
                </View>
              </Pressable>
            </View>
          );
        })}
      </PickerOverlay>

      <PickerOverlay visible={filterSheetOpen} title="필터" onClose={() => setFilterSheetOpen(false)}>
        <View style={styles.filterSection}>
          <Text style={[styles.filterSectionLabel, { color: theme.textMuted }]}>유형</Text>
          <View style={{ flexDirection: 'row', gap: 8 }}>
            {(['all', 'INCOME', 'EXPENSE'] as const).map((v) => {
              const active = typeFilter === v;
              return (
                <Pressable
                  key={v}
                  onPress={() => handleTypeFilter(v)}
                  style={[styles.costToggle, { borderColor: active ? theme.brand : theme.border, backgroundColor: active ? theme.brandSoft : theme.card }]}
                >
                  <Text style={{ color: active ? theme.brand : theme.textMuted, fontWeight: '700', fontSize: 13 }}>{v === 'all' ? '전체' : v === 'INCOME' ? '수입' : '지출'}</Text>
                </Pressable>
              );
            })}
          </View>
        </View>
        {typeFilter !== 'INCOME' && (
          <View style={styles.filterSection}>
            <Text style={[styles.filterSectionLabel, { color: theme.textMuted }]}>고정비 · 변동비</Text>
            <View style={{ flexDirection: 'row', gap: 8 }}>
              {(['FIXED', 'VARIABLE'] as CostType[]).map((c) => {
                const active = costFilter.has(c);
                return (
                  <Pressable
                    key={c}
                    onPress={() => toggleCostFilter(c)}
                    style={[styles.costToggle, { borderColor: active ? theme.brand : theme.border, backgroundColor: active ? theme.brandSoft : theme.card }]}
                  >
                    <Text style={{ color: active ? theme.brand : theme.textMuted, fontWeight: '700', fontSize: 13 }}>{c === 'FIXED' ? '고정비' : '변동비'}</Text>
                  </Pressable>
                );
              })}
            </View>
          </View>
        )}
        {monthCats.length > 0 && (
          <View style={styles.filterSection}>
            <Text style={[styles.filterSectionLabel, { color: theme.textMuted }]}>카테고리 (복수 선택)</Text>
            <View style={styles.filterGrid}>
              {monthCats.map((cat) => {
                const def = catVisual(cat);
                const active = catFilter.has(cat);
                return (
                  <Pressable key={cat} onPress={() => toggleCatFilter(cat)} style={styles.filterCell}>
                    <View style={[styles.filterCellIcon, { backgroundColor: def.color + '22' }, active && { borderWidth: 2, borderColor: theme.brand }]}>
                      <CategoryIcon icon={def.icon} size={22} />
                      {active && (
                        <View style={[styles.filterCheck, { backgroundColor: theme.brand, borderColor: theme.card }]}>{Icon.check('#fff', 8)}</View>
                      )}
                    </View>
                    <Text style={[styles.filterCellName, { color: theme.text }]} numberOfLines={1}>
                      {cat}
                    </Text>
                  </Pressable>
                );
              })}
            </View>
          </View>
        )}
        {(typeFilter !== 'all' || costFilter.size > 0 || catFilter.size > 0) && (
          <Pressable onPress={resetFilters} style={{ alignSelf: 'center', marginTop: 4, marginBottom: 14 }}>
            <Text style={{ color: theme.danger, fontSize: 12.5, fontWeight: '700' }}>필터 초기화</Text>
          </Pressable>
        )}
      </PickerOverlay>

      <ActionSheet
        visible={!!actionTx}
        title={actionTx?.title}
        items={[
          { iconCode: TE.pencil, label: '거래 수정', value: 'edit' },
          { iconCode: TE.trash, label: '거래 삭제', value: 'delete', danger: true },
        ]}
        onSelect={handleTxAction}
        onClose={() => setActionTx(null)}
      />
      <ConfirmDialog visible={!!deleteTxState} title="거래를 삭제할까요?" confirmText="삭제하기" danger loading={deleteTx.isPending} onConfirm={confirmDeleteTx} onClose={() => setDeleteTxState(null)} />

      <ActionSheet
        visible={!!actionRec}
        title={actionRec?.title}
        items={[
          { iconCode: TE.pencil, label: '정기 항목 수정', value: 'edit' },
          { iconCode: TE.trash, label: '정기 항목 삭제', value: 'delete', danger: true },
        ]}
        onSelect={handleRecAction}
        onClose={() => setActionRec(null)}
      />
      <ConfirmDialog
        visible={!!deleteRec}
        title="정기 항목을 삭제할까요?"
        description="더 이상 캘린더에 표시되지 않아요."
        confirmText="삭제하기"
        danger
        loading={deleteRecurring.isPending}
        onConfirm={confirmDeleteRec}
        onClose={() => setDeleteRec(null)}
      />
      <AppToast open={!!toast} text={toast} onClose={() => setToast('')} />
    </SafeAreaView>
  );
}

const styles = StyleSheet.create({
  root: { flex: 1 },
  scroll: { paddingBottom: 100 },
  monthNav: { flexDirection: 'row', alignItems: 'center', justifyContent: 'space-between', paddingTop: 12, paddingHorizontal: 20 },
  monthNavSpacer: { width: 32 },
  monthNavCenter: { flex: 1, flexDirection: 'row', alignItems: 'center', justifyContent: 'center', gap: 16 },
  monthBtn: { width: 32, height: 32, borderRadius: 16, borderWidth: 1, alignItems: 'center', justifyContent: 'center' },
  catIconBtn: { width: 32, height: 32, borderRadius: 10, alignItems: 'center', justifyContent: 'center' },
  monthLabel: { fontSize: 15, fontWeight: '700', minWidth: 90, textAlign: 'center' },
  sectionPad: { paddingHorizontal: 20, paddingTop: 16 },
  summary: { flexDirection: 'row', justifyContent: 'space-between', borderRadius: 14, padding: 16 },
  summaryFiltered: { flexDirection: 'column', borderWidth: 1.5, paddingVertical: 14 },
  summaryFilteredTop: { flexDirection: 'row', justifyContent: 'space-between', alignItems: 'center', marginBottom: 8 },
  summaryFilteredAmounts: { flexDirection: 'row', alignItems: 'baseline', gap: 7 },
  calCard: { marginHorizontal: 20, marginTop: 16, borderRadius: 16, borderWidth: 1 },
  dayHeader: { flexDirection: 'row', alignItems: 'center', justifyContent: 'space-between', marginBottom: 8 },
  dayTitle: { fontSize: 14, fontWeight: '700' },
  dayCard: { borderRadius: 14, borderWidth: 1, overflow: 'hidden' },
  itemIcon: { width: 32, height: 32, borderRadius: 9, alignItems: 'center', justifyContent: 'center' },
  recRight: { flexDirection: 'row', alignItems: 'center', gap: 10 },
  toggleChip: { paddingHorizontal: 8, paddingVertical: 3, borderRadius: 6 },
  recHeader: { flexDirection: 'row', alignItems: 'center', justifyContent: 'space-between', borderRadius: 14, borderWidth: 1, padding: 14 },
  recSectionTitle: { fontSize: 12, fontWeight: '700', marginTop: 12, marginBottom: 8, color: '#8B95A1' },
  recAddBtn: { borderWidth: 1.4, borderRadius: 12, alignItems: 'center', paddingVertical: 12, marginTop: 12 },
  actionBtn: { flexDirection: 'row', alignItems: 'center', justifyContent: 'center', paddingVertical: 12, borderRadius: 12 },
  actionBtnText: { color: '#fff', fontSize: 13, fontWeight: '700' },
  chipRow: { flexDirection: 'row', alignItems: 'center', flexWrap: 'wrap', gap: 6 },
  chipDot: { width: 6, height: 6, borderRadius: 3 },
  tag: { flexDirection: 'row', alignItems: 'center', gap: 6, paddingLeft: 12, paddingRight: 6, paddingVertical: 6, borderRadius: 999 },
  tagText: { fontSize: 11.5, fontWeight: '700' },
  tagX: { width: 16, height: 16, borderRadius: 8, alignItems: 'center', justifyContent: 'center' },
  filterIconBtn: { width: 34, height: 34, borderRadius: 10, borderWidth: 1, alignItems: 'center', justifyContent: 'center' },
  sortBtn: { height: 34, flexDirection: 'row', alignItems: 'center', gap: 6, paddingHorizontal: 11, borderRadius: 10, borderWidth: 1 },
  sortHint: { fontSize: 12, paddingHorizontal: 20, textAlign: 'center' },
  sortSection: { paddingHorizontal: 20, marginTop: 14, marginBottom: 4 },
  sortOption: { flexDirection: 'row', alignItems: 'center', gap: 12, paddingHorizontal: 20, paddingVertical: 12 },
  radio: { width: 20, height: 20, borderRadius: 10, borderWidth: 2, alignItems: 'center', justifyContent: 'center' },
  radioDot: { width: 10, height: 10, borderRadius: 5 },
  groupLabelRow: { flexDirection: 'row', alignItems: 'center', gap: 6 },
  rankLeft: { flexDirection: 'row', alignItems: 'center', gap: 8 },
  rankNum: { width: 16, textAlign: 'center', fontSize: 11, fontWeight: '800' },
  filterSection: { paddingHorizontal: 20, paddingBottom: 18 },
  filterSectionLabel: { fontSize: 11.5, fontWeight: '800', marginBottom: 10 },
  costToggle: { flex: 1, alignItems: 'center', paddingVertical: 10, borderRadius: 10, borderWidth: 1.5 },
  filterGrid: { flexDirection: 'row', flexWrap: 'wrap' },
  filterCell: { width: '25%', alignItems: 'center', paddingVertical: 8, gap: 5 },
  filterCellIcon: { width: 46, height: 46, borderRadius: 14, alignItems: 'center', justifyContent: 'center', position: 'relative' },
  filterCheck: { position: 'absolute', top: -4, right: -4, width: 16, height: 16, borderRadius: 8, borderWidth: 2, alignItems: 'center', justifyContent: 'center' },
  filterCellName: { fontSize: 11, fontWeight: '600', maxWidth: 60, textAlign: 'center' },
  catCard: { borderRadius: 14, borderWidth: 1, padding: 14 },
  catCardTitle: { fontSize: 12.5, fontWeight: '700', marginBottom: 10 },
  catBarRow: { flexDirection: 'row', alignItems: 'center', gap: 8, marginBottom: 7 },
  catBarName: { fontSize: 11, width: 46 },
  catBarTrack: { flex: 1, height: 7, borderRadius: 4, overflow: 'hidden' },
  catBarFill: { height: '100%', borderRadius: 4 },
  catBarAmt: { fontSize: 10.5, minWidth: 58, textAlign: 'right' },
  resetBtn: { marginTop: 4, borderWidth: 1.4, borderRadius: 999, paddingHorizontal: 14, paddingVertical: 7 },
});

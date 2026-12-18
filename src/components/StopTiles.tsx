import { useMemo, type ReactNode } from "react";
import {
  DndContext,
  KeyboardSensor,
  PointerSensor,
  closestCenter,
  useSensor,
  useSensors,
} from "@dnd-kit/core";
import {
  SortableContext,
  arrayMove,
  sortableKeyboardCoordinates,
  useSortable,
  verticalListSortingStrategy,
} from "@dnd-kit/sortable";
import { CSS } from "@dnd-kit/utilities";
import { GripVertical, Ellipsis } from "lucide-react";
import { SOMETIMES_STOP_LABEL } from "@/lib/types";

function Tile({
  id,
  index,
  name,
  time,
  sometimes,
  children,
  testId,
}: {
  id: string;
  index: number;
  name: string;
  time?: string;
  sometimes?: boolean;
  children: ReactNode;
  testId?: string;
}) {
  const {
    attributes,
    listeners,
    setNodeRef,
    setActivatorNodeRef,
    transform,
    transition,
    isDragging,
  } = useSortable({ id });
  return (
    <li
      ref={setNodeRef}
      data-testid={testId}
      style={{ transform: CSS.Translate.toString(transform), transition }}
      className={`relative min-w-0 rounded-md border bg-surface text-mini ${isDragging ? "z-10 border-brand shadow-xl ring-2 ring-brand" : "border-line"}`}
    >
      <button
        type="button"
        ref={setActivatorNodeRef}
        {...attributes}
        {...listeners}
        aria-label={`Przeciągnij przystanek ${index + 1}: ${name}`}
        className="flex h-7 w-[calc(100%-2rem)] touch-none select-none items-center gap-1 rounded-md pl-1 text-left font-semibold text-ink cursor-grab active:cursor-grabbing"
      >
        <GripVertical className="h-3.5 w-3.5 shrink-0 text-mute" />
        <span className="metric grid h-5 min-w-5 shrink-0 place-items-center rounded-full bg-brand-soft px-1 text-brand-ink">
          {index + 1}
        </span>
        <span className="min-w-0 flex-1 truncate" title={name}>
          {name}
        </span>
        {sometimes && (
          <span
            className="shrink-0 text-brand-ink"
            title={SOMETIMES_STOP_LABEL}
            aria-label={SOMETIMES_STOP_LABEL}
          >
            *
          </span>
        )}
        {time && <span className="metric shrink-0 text-mute">{time}</span>}
      </button>
      <details>
        <summary
          className="absolute right-0 top-0 flex h-7 w-8 cursor-pointer list-none items-center justify-center rounded-md text-mute hover:bg-raised [&::-webkit-details-marker]:hidden"
          aria-label={`Opcje przystanku ${index + 1}: ${name}`}
        >
          <Ellipsis className="h-4 w-4" />
        </summary>
        <div className="flex flex-wrap items-center justify-end gap-2 border-t border-line p-2">
          <b className="w-full break-words">{name}</b>
          {children}
        </div>
      </details>
    </li>
  );
}
export default function StopTiles<
  T extends {
    name: string;
    time?: string;
    sometimes?: boolean;
    id?: string;
    stopId?: string | null;
  },
>({
  items,
  onChange,
  children,
  testId,
}: {
  items: T[];
  onChange: (items: T[]) => void;
  children: (item: T, index: number) => ReactNode;
  testId?: string;
}) {
  const sensors = useSensors(
    useSensor(PointerSensor, { activationConstraint: { distance: 6 } }),
    useSensor(KeyboardSensor, { coordinateGetter: sortableKeyboardCoordinates }),
  );
  // A loop can visit the same platform twice. Track each occurrence, not the GTFS id.
  const ids = useMemo(() => {
    const counts = new Map<string, number>();
    return items.map((item) => {
      const id = item.stopId ?? item.id ?? item.name;
      const count = counts.get(id) ?? 0;
      counts.set(id, count + 1);
      return `${id}:${count}`;
    });
  }, [items]);
  return (
    <div className="min-w-0">
      <p className="mb-2 text-mini text-mute">
        Chwyć nazwę przystanku i przeciągnij kafelek na nowe miejsce.
      </p>
      <DndContext
        sensors={sensors}
        collisionDetection={closestCenter}
        accessibility={{
          screenReaderInstructions: {
            draggable:
              "Spacja rozpoczyna przenoszenie. Użyj strzałek i zatwierdź spacją. Escape anuluje.",
          },
          announcements: {
            onDragStart: ({ active }) =>
              `Przenosisz przystanek ${items[ids.indexOf(String(active.id))]?.name}.`,
            onDragOver: ({ over }) =>
              over ? `Pozycja ${ids.indexOf(String(over.id)) + 1}` : undefined,
            onDragEnd: ({ over }) =>
              over ? `Nowa pozycja: ${ids.indexOf(String(over.id)) + 1}` : "Bez zmian",
            onDragCancel: () => "Anulowano przenoszenie.",
          },
        }}
        onDragEnd={({ active, over }) => {
          if (!over || over.id === active.id) return;
          const from = ids.indexOf(String(active.id)),
            to = ids.indexOf(String(over.id));
          if (from >= 0 && to >= 0) onChange(arrayMove(items, from, to));
        }}
      >
        <SortableContext items={ids} strategy={verticalListSortingStrategy}>
          <ol className="grid min-w-0 gap-0.5">
            {items.map((item, i) => (
              <Tile
                key={ids[i]}
                id={ids[i]}
                index={i}
                name={item.name}
                time={item.time}
                sometimes={item.sometimes}
                testId={testId}
              >
                {children(item, i)}
              </Tile>
            ))}
          </ol>
        </SortableContext>
      </DndContext>
    </div>
  );
}

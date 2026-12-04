import { type Task } from "wasp/entities";

import {
  createTask,
  deleteTask,
  queueSchedule,
  latestScheduleRequest,
  getWorkspaceTasks,
  listWorkspaces,
  getGptResponses,
  updateTask,
  useQuery,
} from "wasp/client/operations";
import { Link, routes } from "wasp/client/router";

import { ArrowRight, Loader2, Trash2 } from "lucide-react";
import { useSearchParams } from "react-router";
import {
  generatedScheduleSchema,
  isTaskDuration,
  taskDuration,
} from "./schedule";
import { useEffect, useRef, useMemo, useState } from "react";
import { Button } from "../client/components/ui/button";
import {
  Card,
  CardContent,
  CardHeader,
  CardTitle,
} from "../client/components/ui/card";
import { Checkbox } from "../client/components/ui/checkbox";
import { Input } from "../client/components/ui/input";
import { Label } from "../client/components/ui/label";
import { ToastAction } from "../client/components/ui/toast";
import { toast } from "../client/hooks/use-toast";
import { cn } from "../client/utils";
import type {
  GeneratedSchedule,
  Task as ScheduleTask,
  TaskItem,
  TaskPriority,
} from "./schedule";

export function DemoAppPage() {
  const teams = useQuery(listWorkspaces);
  const [params, setParams] = useSearchParams();
  const selected = params.get("org");
  const team = selected
    ? teams.data?.find((t) => t.slug === selected)
    : teams.data?.length === 1
      ? teams.data[0]
      : undefined;
  return (
    <div className="py-10 lg:mt-10">
      <div className="mx-auto max-w-7xl px-6 lg:px-8">
        <div className="mx-auto max-w-4xl text-center">
          <h2 className="text-foreground mt-2 text-4xl font-bold tracking-tight sm:text-5xl">
            <span className="text-primary">AI</span> Day Scheduler
          </h2>
        </div>
        <p className="text-muted-foreground mx-auto mt-6 max-w-2xl text-center text-lg leading-8">
          Plan the day together. Members can edit tasks and see saved schedules.
          Generating a schedule uses the requesting account's subscription or
          credits.
        </p>
        <label>
          Workspace{" "}
          <select
            value={team?.slug ?? ""}
            onChange={(e) => setParams({ org: e.target.value })}
          >
            <option value="" disabled>
              Select a workspace
            </option>
            {teams.data?.map((t) => (
              <option key={t.id} value={t.slug}>
                {t.name}
              </option>
            ))}
          </select>
        </label>{" "}
        <Link to={routes.WorkspacesRoute.to}>
          Manage workspaces and invitations
        </Link>
        {teams.isLoading ? (
          <p>Loading workspaces…</p>
        ) : teams.error ? (
          <p role="alert">{teams.error.message}</p>
        ) : !team ? (
          <p>
            {selected
              ? "Workspace unavailable."
              : teams.data?.length
                ? "Choose a workspace to open its scheduler."
                : "Create or join a workspace to start planning."}
          </p>
        ) : (
          <Card className="bg-muted/10 my-8">
            <CardContent className="mx-auto my-8 space-y-10 px-6 py-10 sm:w-[90%] md:w-[70%] lg:w-[50%]">
              <NewTaskForm key={team.id} orgId={team.id} />
            </CardContent>
          </Card>
        )}
      </div>
    </div>
  );
}

function NewTaskForm({ orgId }: { orgId: string }) {
  const [description, setDescription] = useState<string>("");
  const [todaysHours, setTodaysHours] = useState<number>(8);
  const history = useQuery(getGptResponses, { orgId });
  const [selectedPlan, setSelectedPlan] = useState("");
  const latest = useQuery(
    latestScheduleRequest,
    { orgId },
    { refetchInterval: 3000 },
  );
  const retryKey = useRef<{ hours: number; id: string } | null>(null);
  const refreshHistory = history.refetch;
  useEffect(() => {
    if (latest.data?.state === "COMPLETED") void refreshHistory();
  }, [latest.data?.id, latest.data?.state, refreshHistory]);
  const running =
    latest.data?.state === "QUEUED" || latest.data?.state === "RUNNING";
  const saved =
    history.data?.find((p) => p.id === selectedPlan) ?? history.data?.[0];
  const response = useMemo(() => {
    if (!saved) return null;
    try {
      return generatedScheduleSchema.parse(JSON.parse(saved.content));
    } catch {
      return null;
    }
  }, [saved]);
  const [isPlanGenerating, setIsPlanGenerating] = useState<boolean>(false);

  const {
    data: tasks,
    isLoading: isTasksLoading,
    error: tasksError,
  } = useQuery(getWorkspaceTasks, { orgId });

  const addingTask = useRef(false);
  const [isAddingTask, setIsAddingTask] = useState(false);
  const handleSubmit = async () => {
    const text = description.trim();
    if (!text || addingTask.current) return;
    addingTask.current = true;
    setIsAddingTask(true);
    try {
      await createTask({ orgId, description: text });
      setDescription("");
    } catch (err) {
      toast({
        title: "Could not add task",
        description: err instanceof Error ? err.message : "Try again.",
        variant: "destructive",
      });
    } finally {
      addingTask.current = false;
      setIsAddingTask(false);
    }
  };

  const handleGeneratePlan = async () => {
    try {
      setIsPlanGenerating(true);
      if (retryKey.current?.hours !== todaysHours)
        retryKey.current = { hours: todaysHours, id: crypto.randomUUID() };
      await queueSchedule({
        requestId: retryKey.current.id,
        orgId,
        hours: todaysHours,
      });
      await latest.refetch();
      retryKey.current = null;
      setSelectedPlan("");
    } catch (err) {
      const statusCode =
        err && typeof err === "object" && "statusCode" in err
          ? err.statusCode
          : undefined;
      if (statusCode === 402) {
        toast({
          title: "⚠️ You are out of credits!",
          style: {
            minWidth: "400px",
          },
          action: (
            <ToastAction
              altText="Go to pricing page to buy credits/subscription"
              asChild
            >
              <Link to={routes.PricingPageRoute.to}>
                Go to pricing page <ArrowRight className="ml-1 h-4 w-4" />
              </Link>
            </ToastAction>
          ),
        });
      } else {
        toast({
          title: "Error",
          description:
            err instanceof Error ? err.message : "Something went wrong",
          variant: "destructive",
        });
      }
    } finally {
      setIsPlanGenerating(false);
    }
  };

  return (
    <div className="flex flex-col justify-center gap-10">
      <div className="flex flex-col gap-3">
        <div className="flex items-center justify-between gap-3">
          <Input
            type="text"
            id="description"
            className="flex-1"
            placeholder="Enter task description"
            aria-label="Task description"
            disabled={isAddingTask}
            value={description}
            onChange={(e) => setDescription(e.currentTarget.value)}
            onKeyDown={(e) => {
              if (e.key === "Enter") {
                handleSubmit();
              }
            }}
          />
          <Button
            type="button"
            onClick={handleSubmit}
            disabled={isAddingTask || !description.trim()}
            variant="default"
            size="default"
          >
            Add Task
          </Button>
        </div>
      </div>

      <div className="col-span-full space-y-10">
        {isTasksLoading ? (
          <div role="status" className="text-muted-foreground">
            Loading tasks…
          </div>
        ) : tasksError ? (
          <p role="alert">Could not load tasks. Refresh to try again.</p>
        ) : tasks && tasks.length > 0 ? (
          <div className="space-y-4">
            {tasks.map((task: Task) => (
              <Todo
                key={task.id}
                id={task.id}
                orgId={orgId}
                isDone={task.isDone}
                description={task.description}
                time={task.time}
              />
            ))}
            <div className="flex flex-col gap-3">
              <div className="flex items-center justify-between gap-3">
                <Label
                  htmlFor="time"
                  className="text-muted-foreground text-nowrap text-sm font-semibold"
                >
                  How many hours will you work today?
                </Label>
                <Input
                  type="number"
                  id="time"
                  step={0.5}
                  min={1}
                  max={24}
                  className="min-w-28 text-center"
                  value={todaysHours}
                  onChange={(e) => setTodaysHours(+e.currentTarget.value)}
                />
              </div>
            </div>
          </div>
        ) : (
          <div className="text-muted-foreground text-center">
            Add tasks to begin
          </div>
        )}
      </div>

      <Button
        type="button"
        disabled={
          isPlanGenerating ||
          running ||
          !!tasksError ||
          !tasks?.length ||
          todaysHours < 1 ||
          todaysHours > 24
        }
        onClick={() => handleGeneratePlan()}
        variant="default"
        size="default"
        className="w-full"
        data-testid="generate-schedule-button"
      >
        {isPlanGenerating ? (
          <>
            <Loader2 className="mr-2 inline-block animate-spin" />
            Generating...
          </>
        ) : (
          "Generate Schedule"
        )}
      </Button>

      {latest.data && (
        <p role="status">
          {
            {
              QUEUED: "Schedule queued.",
              RUNNING: "Generating your schedule…",
              FAILED: "Generation failed. Any reserved credit was refunded.",
              CANCELLED:
                "Generation cancelled. Any reserved credit was refunded.",
              COMPLETED: "Schedule saved.",
            }[latest.data.state]
          }
        </p>
      )}
      {!!history.data?.length && (
        <div className="flex flex-col">
          <h3 className="text-foreground mb-4 text-lg font-semibold">
            Saved schedules
          </h3>
          <label>
            Generated at{" "}
            <select
              value={saved?.id}
              onChange={(e) => setSelectedPlan(e.target.value)}
            >
              {history.data.map((plan) => (
                <option key={plan.id} value={plan.id}>
                  {new Date(plan.createdAt).toLocaleString()}
                </option>
              ))}
            </select>
          </label>
          {response ? (
            <Schedule key={saved?.id} schedule={response} />
          ) : (
            <p>This saved schedule has an unrecognized format.</p>
          )}
        </div>
      )}
    </div>
  );
}

type TodoProps = Pick<Task, "orgId" | "id" | "isDone" | "description" | "time">;

function Todo({ orgId, id, isDone, description, time }: TodoProps) {
  const [draftTime, setDraftTime] = useState<string | null>(null);
  const [isSaving, setIsSaving] = useState(false);
  const saving = useRef(false);

  const mutate = async (change: () => Promise<unknown>) => {
    if (saving.current) return;
    saving.current = true;
    setIsSaving(true);
    try {
      await change();
    } catch (err) {
      toast({
        title: "Could not update task",
        description: err instanceof Error ? err.message : "Try again.",
        variant: "destructive",
      });
    } finally {
      saving.current = false;
      setIsSaving(false);
    }
  };

  const saveDuration = async () => {
    if (draftTime === null || saving.current) return;
    if (draftTime !== time) {
      if (!isTaskDuration(draftTime)) {
        toast({
          title: "Enter a duration from 0.5 to 24 hours",
          description: "Use half-hour increments.",
          variant: "destructive",
        });
      } else {
        await mutate(() => updateTask({ orgId, id, time: draftTime }));
      }
    }
    setDraftTime(null);
  };

  return (
    <Card className="p-4">
      <div className="flex w-full items-center justify-between">
        <div className="flex w-full items-center justify-between gap-5">
          <div className="flex items-center gap-3">
            <Checkbox
              checked={isDone}
              aria-label={`Mark ${description} ${
                isDone ? "incomplete" : "complete"
              }`}
              disabled={isSaving}
              onCheckedChange={(checked) =>
                void mutate(() =>
                  updateTask({ orgId, id, isDone: checked === true }),
                )
              }
              className="data-[state=checked]:bg-primary data-[state=checked]:border-primary"
            />
            <span
              className={cn("text-foreground", {
                "text-muted-foreground line-through": isDone,
              })}
            >
              {description}
            </span>
          </div>
          <div className="flex items-center gap-2">
            <Input
              aria-label={`Hours for ${description}`}
              type="number"
              min={taskDuration.min}
              max={taskDuration.max}
              step={taskDuration.step}
              className="w-18 h-8 text-center text-xs"
              disabled={isDone}
              readOnly={isSaving}
              value={draftTime ?? time}
              onChange={(e) => setDraftTime(e.currentTarget.value)}
              onBlur={() => void saveDuration()}
              onKeyDown={(e) => {
                if (e.key === "Enter") e.currentTarget.blur();
              }}
            />
            <span
              className={cn("text-muted-foreground text-xs italic", {
                "text-muted-foreground": isDone,
              })}
            >
              hrs
            </span>
          </div>
        </div>
        <div className="w-15 flex items-center justify-end">
          <Button
            variant="ghost"
            size="sm"
            disabled={isSaving}
            onClick={() => void mutate(() => deleteTask({ orgId, id }))}
            aria-label={`Remove ${description}`}
            title="Remove task"
            className="text-destructive hover:text-destructive/80 h-auto p-1"
          >
            <Trash2 size="20" />
          </Button>
        </div>
      </div>
    </Card>
  );
}

function Schedule({ schedule }: { schedule: GeneratedSchedule }) {
  return (
    <div className="flex flex-col gap-6 py-6" data-testid="schedule">
      <div className="space-y-4">
        {schedule.tasks.length ? (
          schedule.tasks
            .map((task) => (
              <TaskCard
                key={task.name}
                task={task}
                taskItems={schedule.taskItems}
              />
            ))
            .sort((a, b) => {
              const priorityOrder: TaskPriority[] = ["low", "medium", "high"];
              if (a.props.task.priority && b.props.task.priority) {
                return (
                  priorityOrder.indexOf(b.props.task.priority) -
                  priorityOrder.indexOf(a.props.task.priority)
                );
              } else {
                return 0;
              }
            })
        ) : (
          <div className="text-muted-foreground text-center">
            This saved schedule has no tasks.
          </div>
        )}
      </div>
    </div>
  );
}

function TaskCard({
  task,
  taskItems,
}: {
  task: ScheduleTask;
  taskItems: TaskItem[];
}) {
  const taskPriorityToColorMap: Record<TaskPriority, string> = {
    high: "bg-destructive/10 border-destructive/20 text-red-500",
    medium: "bg-warning/10 border-warning/20 text-warning",
    low: "bg-success/10 border-success/20 text-success",
  };

  return (
    <Card className={cn("border-2", taskPriorityToColorMap[task.priority])}>
      <CardHeader className="pb-3">
        <CardTitle className="flex items-center justify-between text-base">
          <span>{task.name}</span>
          <span className="text-xs font-medium italic">
            {" "}
            {task.priority} priority
          </span>
        </CardTitle>
      </CardHeader>
      <CardContent className="pt-0">
        {taskItems ? (
          <ul className="space-y-2">
            {taskItems.map((taskItem) => {
              if (taskItem.taskName === task.name) {
                return (
                  <TaskCardItem key={taskItem.description} {...taskItem} />
                );
              }
              return null;
            })}
          </ul>
        ) : (
          <div className="text-muted-foreground text-center">
            OpenAI didn't return any Task Items. Try again.
          </div>
        )}
      </CardContent>
    </Card>
  );
}

function TaskCardItem({ description, time }: TaskItem) {
  const [isDone, setIsDone] = useState<boolean>(false);

  const formattedTime = useMemo(() => {
    if (time === 0) return "0min";
    const hours = Math.floor(time);
    const minutes = Math.round((time - hours) * 60);

    const parts: string[] = [];
    if (hours > 0) parts.push(`${hours}hr`);
    if (minutes > 0) parts.push(`${minutes}min`);

    return parts.join(" ");
  }, [time]);

  const handleCheckedChange = (checked: boolean | "indeterminate") => {
    setIsDone(checked === true);
  };

  return (
    <li className="flex items-center justify-between gap-4 rounded-md p-2">
      <div className="flex flex-1 items-center gap-3">
        <Checkbox
          checked={isDone}
          onCheckedChange={handleCheckedChange}
          className="data-[state=checked]:bg-primary data-[state=checked]:border-primary"
        />
        <span
          className={cn("text-sm leading-tight", {
            "text-muted-foreground line-through opacity-50": isDone,
          })}
        >
          {description}
        </span>
      </div>
      <span
        className={cn("text-muted-foreground text-sm", {
          "line-through opacity-50": isDone,
        })}
      >
        {formattedTime}
      </span>
    </li>
  );
}

import { useTranslation } from "react-i18next";

import { Page } from "../components/page.tsx";
import { TaskList } from "../modules/schedules/task-list.tsx";

/** What the agent is sent on its own, and what came of each run. */
export function TasksPage() {
  const { t } = useTranslation();

  return (
    <Page title={t("nav.tasks")}>
      <TaskList />
    </Page>
  );
}

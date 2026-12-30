-- A round makes several calls at once as often as not, so a task's bound on rounds becomes three calls for each.
UPDATE `scheduled_tasks` SET `max_tool_calls` = min(`max_turns` * 3, 1500);

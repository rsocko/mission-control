export function myDaySuggestionOrder(today: '?' | '$2'): string {
  return `
    CASE
      WHEN t.due_date < ${today} AND t.priority = 'critical' THEN 0
      WHEN t.due_date < ${today} THEN 1
      WHEN t.due_date = ${today} THEN 2
      WHEN t.priority = 'critical' THEN 3
      WHEN t.priority = 'high' THEN 4
      WHEN t.planning_horizon = 'next' THEN 5
      WHEN t.planning_horizon = 'soon' THEN 6
      ELSE 7
    END,
    CASE t.priority WHEN 'critical' THEN 0 WHEN 'high' THEN 1
      WHEN 'medium' THEN 2 WHEN 'low' THEN 3 ELSE 4 END,
    CASE t.planning_horizon WHEN 'next' THEN 0 WHEN 'soon' THEN 1
      WHEN 'later' THEN 2 WHEN 'someday' THEN 3 ELSE 4 END,
    CASE WHEN t.due_date IS NULL THEN 1 ELSE 0 END,
    t.due_date,
    t.push_count DESC,
    t.updated_at DESC,
    t.id
  `;
}

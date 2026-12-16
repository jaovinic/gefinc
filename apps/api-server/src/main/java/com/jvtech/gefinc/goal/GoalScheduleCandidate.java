package com.jvtech.gefinc.goal;

/** Meta que o job deve examinar: só identificadores. */
public record GoalScheduleCandidate(long userId, long goalId) {}

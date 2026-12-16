package com.jvtech.gefinc.goal;

import jakarta.persistence.Column;
import jakarta.persistence.Embeddable;
import java.io.Serializable;
import java.time.LocalDate;

/** Um registro por meta e dia: é o que impede debitar a mesma ocorrência duas vezes. */
@Embeddable
public record GoalScheduleRunId(
    @Column(name = "goal_id", nullable = false, updatable = false) long goalId,
    @Column(name = "occurrence_date", nullable = false, updatable = false) LocalDate occurrenceDate)
    implements Serializable {}

package com.jvtech.gefinc.alert;

import java.util.Optional;
import org.springframework.data.jpa.repository.JpaRepository;

/** Toda consulta é filtrada pelo usuário dono (Princípio III). */
public interface AlertPreferenceRepository extends JpaRepository<AlertPreference, Long> {

  Optional<AlertPreference> findByUserId(long userId);
}

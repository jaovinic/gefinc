package com.jvtech.gefinc.tag;

import java.util.Collection;
import java.util.List;
import java.util.Optional;
import org.springframework.data.jpa.repository.JpaRepository;
import org.springframework.data.jpa.repository.Query;
import org.springframework.data.repository.query.Param;

/** Toda consulta é filtrada pelo usuário dono (Princípio III). */
public interface TagRepository extends JpaRepository<Tag, Long> {

  @Query("select t from Tag t where t.userId = :userId order by lower(t.name), t.id")
  List<Tag> findAllOfUser(@Param("userId") long userId);

  Optional<Tag> findByIdAndUserId(long id, long userId);

  List<Tag> findAllByUserIdAndIdIn(long userId, Collection<Long> ids);

  @Query(
      "select count(t) > 0 from Tag t where t.userId = :userId"
          + " and lower(t.name) = lower(:name)"
          + " and (:excludeId is null or t.id <> :excludeId)")
  boolean nameExists(
      @Param("userId") long userId, @Param("name") String name, @Param("excludeId") Long excludeId);
}

package com.jvtech.gefinc.tag;

import java.util.Collection;
import java.util.List;
import org.springframework.data.jpa.repository.JpaRepository;
import org.springframework.data.jpa.repository.Modifying;
import org.springframework.data.jpa.repository.Query;
import org.springframework.data.repository.query.Param;

/** Associações entre grupos de lançamento e tags, sempre filtradas por {@code user_id}. */
public interface TransactionGroupTagRepository
    extends JpaRepository<TransactionGroupTag, TransactionGroupTagId> {

  record GroupTagRow(long groupId, Tag tag) {}

  @Query(
      "select new com.jvtech.gefinc.tag.TransactionGroupTagRepository$GroupTagRow(gt.groupId, t)"
          + " from TransactionGroupTag gt, Tag t"
          + " where gt.tagId = t.id and gt.userId = t.userId"
          + " and gt.userId = :userId and gt.groupId in :groupIds"
          + " order by lower(t.name), t.id")
  List<GroupTagRow> findTagsByGroupIds(
      @Param("userId") long userId, @Param("groupIds") Collection<Long> groupIds);

  @Modifying
  @Query("delete from TransactionGroupTag gt where gt.userId = :userId and gt.groupId = :groupId")
  void deleteByUserIdAndGroupId(@Param("userId") long userId, @Param("groupId") long groupId);
}

package com.jvtech.gefinc.tag;

import jakarta.persistence.Column;
import jakarta.persistence.Entity;
import jakarta.persistence.Id;
import jakarta.persistence.IdClass;
import jakarta.persistence.Table;

/** Associação entre um grupo de lançamento e uma tag, sempre isolada por {@code user_id}. */
@Entity
@Table(name = "transaction_group_tags")
@IdClass(TransactionGroupTagId.class)
public class TransactionGroupTag {

  @Id
  @Column(name = "group_id", nullable = false, updatable = false)
  private long groupId;

  @Id
  @Column(name = "tag_id", nullable = false, updatable = false)
  private long tagId;

  @Column(name = "user_id", nullable = false, updatable = false)
  private long userId;

  protected TransactionGroupTag() {}

  public TransactionGroupTag(long groupId, long tagId, long userId) {
    this.groupId = groupId;
    this.tagId = tagId;
    this.userId = userId;
  }

  public long getGroupId() {
    return groupId;
  }

  public long getTagId() {
    return tagId;
  }

  public long getUserId() {
    return userId;
  }
}

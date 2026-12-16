package com.jvtech.gefinc.tag;

import java.io.Serializable;
import java.util.Objects;

/** Chave composta da tabela de junção {@code transaction_group_tags}. */
public class TransactionGroupTagId implements Serializable {

  private long groupId;
  private long tagId;

  public TransactionGroupTagId() {}

  public TransactionGroupTagId(long groupId, long tagId) {
    this.groupId = groupId;
    this.tagId = tagId;
  }

  public long getGroupId() {
    return groupId;
  }

  public long getTagId() {
    return tagId;
  }

  @Override
  public boolean equals(Object o) {
    if (this == o) {
      return true;
    }
    if (!(o instanceof TransactionGroupTagId that)) {
      return false;
    }
    return groupId == that.groupId && tagId == that.tagId;
  }

  @Override
  public int hashCode() {
    return Objects.hash(groupId, tagId);
  }
}

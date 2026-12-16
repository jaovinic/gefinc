package com.jvtech.gefinc.tag;

import jakarta.persistence.Column;
import jakarta.persistence.Entity;
import jakarta.persistence.GeneratedValue;
import jakarta.persistence.GenerationType;
import jakarta.persistence.Id;
import jakarta.persistence.Table;
import java.time.Instant;

/** Tag transversal reutilizável pertencente a um usuário (Princípio III). */
@Entity
@Table(name = "tags")
public class Tag {

  @Id
  @GeneratedValue(strategy = GenerationType.IDENTITY)
  private Long id;

  @Column(name = "user_id", nullable = false, updatable = false)
  private long userId;

  @Column(nullable = false, length = 50)
  private String name;

  @Column(name = "color_hex", nullable = false, length = 7)
  private String colorHex;

  @Column(name = "created_at", nullable = false, updatable = false)
  private Instant createdAt;

  protected Tag() {}

  public Tag(long userId, String name, String colorHex, Instant createdAt) {
    this.userId = userId;
    this.name = name;
    this.colorHex = colorHex;
    this.createdAt = createdAt;
  }

  public Long getId() {
    return id;
  }

  public long getUserId() {
    return userId;
  }

  public String getName() {
    return name;
  }

  public String getColorHex() {
    return colorHex;
  }

  public Instant getCreatedAt() {
    return createdAt;
  }

  public void setName(String name) {
    this.name = name;
  }

  public void setColorHex(String colorHex) {
    this.colorHex = colorHex;
  }
}

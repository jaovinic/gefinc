package com.jvtech.gefinc.account;

import jakarta.persistence.Column;
import jakarta.persistence.Convert;
import jakarta.persistence.Entity;
import jakarta.persistence.EnumType;
import jakarta.persistence.Enumerated;
import jakarta.persistence.GeneratedValue;
import jakarta.persistence.GenerationType;
import jakarta.persistence.Id;
import jakarta.persistence.Table;
import jakarta.persistence.Version;
import java.math.BigDecimal;
import org.hibernate.annotations.JdbcTypeCode;
import org.hibernate.type.SqlTypes;

@Entity
@Table(name = "accounts")
public class Account {

  @Id
  @GeneratedValue(strategy = GenerationType.IDENTITY)
  private Long id;

  @Column(name = "user_id", nullable = false, updatable = false)
  private long userId;

  @Column(nullable = false)
  private String name;

  @Enumerated(EnumType.STRING)
  @Column(nullable = false, updatable = false)
  private AccountType type;

  @JdbcTypeCode(SqlTypes.SMALLINT)
  @Column(name = "closing_day")
  private Integer closingDay;

  @JdbcTypeCode(SqlTypes.SMALLINT)
  @Column(name = "due_day")
  private Integer dueDay;

  @Enumerated(EnumType.STRING)
  @Column(name = "holder_type")
  private HolderType holderType;

  @Convert(converter = AccountIconConverter.class)
  @Column(name = "icon")
  private AccountIcon icon;

  @Column(name = "bank_account_id")
  private Long bankAccountId;

  @Column(name = "color_hex", length = 7)
  private String colorHex;

  @Column(name = "opening_balance", nullable = false, precision = 19, scale = 2)
  private BigDecimal openingBalance = BigDecimal.ZERO.setScale(2);

  @Column(name = "include_in_balance", nullable = false)
  private boolean includeInBalance = true;

  @Column(name = "credit_limit", precision = 19, scale = 2)
  private BigDecimal creditLimit;

  @Column(nullable = false)
  private boolean active = true;

  @Version private long version;

  protected Account() {}

  public Account(long userId, String name, AccountType type, Integer closingDay, Integer dueDay) {
    this.userId = userId;
    this.name = name;
    this.type = type;
    this.closingDay = closingDay;
    this.dueDay = dueDay;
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

  public AccountType getType() {
    return type;
  }

  public Integer getClosingDay() {
    return closingDay;
  }

  public Integer getDueDay() {
    return dueDay;
  }

  public HolderType getHolderType() {
    return holderType;
  }

  public AccountIcon getIcon() {
    return icon;
  }

  public Long getBankAccountId() {
    return bankAccountId;
  }

  public String getColorHex() {
    return colorHex;
  }

  public BigDecimal getOpeningBalance() {
    return openingBalance;
  }

  public boolean isIncludeInBalance() {
    return includeInBalance;
  }

  public BigDecimal getCreditLimit() {
    return creditLimit;
  }

  public boolean isActive() {
    return active;
  }

  public long getVersion() {
    return version;
  }

  public boolean isCreditCard() {
    return type == AccountType.CREDIT_CARD;
  }

  public boolean isStoreCredit() {
    return type == AccountType.STORE_CREDIT;
  }

  public boolean holdsBalance() {
    return type.holdsBalance();
  }

  public void rename(String name) {
    this.name = name;
  }

  public void changeDays(Integer closingDay, Integer dueDay) {
    this.closingDay = closingDay;
    this.dueDay = dueDay;
  }

  public void changeProfile(HolderType holderType, AccountIcon icon, Long bankAccountId) {
    this.holderType = holderType;
    this.icon = icon;
    this.bankAccountId = bankAccountId;
  }

  /** Cor do ícone em {@code #RRGGBB} maiúsculo; {@code null} volta ao visual padrão do tipo. */
  public void changeColor(String colorHex) {
    this.colorHex = colorHex;
  }

  public void setOpeningBalance(BigDecimal openingBalance) {
    this.openingBalance = openingBalance.setScale(2);
  }

  public void setIncludeInBalance(boolean includeInBalance) {
    this.includeInBalance = includeInBalance;
  }

  public void setCreditLimit(BigDecimal creditLimit) {
    this.creditLimit = creditLimit == null ? null : creditLimit.setScale(2);
  }

  public void setActive(boolean active) {
    this.active = active;
  }
}

import { Column, Entity, Index, JoinColumn, JoinTable, ManyToMany, ManyToOne, PrimaryColumn } from 'typeorm';
import { TenantEntity } from '@/common/base.entity';
import { OrgUnit } from '@/modules/organizations/org-unit.entity';
import type { DataScope } from '@/common/request-context';

@Entity('permissions')
export class Permission {
  @PrimaryColumn() key: string;
  @Column() module: string;
  @Column() description: string;
}

@Entity('roles')
@Index(['organizationId', 'key'], { unique: true })
export class Role extends TenantEntity {
  @Column() key: string;
  @Column() name: string;
  @Column({ type: 'varchar', default: '' }) description: string;
  @Column({ type: 'varchar', default: 'own' }) dataScope: DataScope;
  @Column({ default: false }) isSystem: boolean;
  @ManyToMany(() => Permission, { eager: false })
  @JoinTable({ name: 'role_permissions', joinColumn: { name: 'role_id' }, inverseJoinColumn: { name: 'permission_key', referencedColumnName: 'key' } })
  permissions?: Permission[];
}

@Entity('teams')
@Index(['organizationId', 'name'], { unique: true })
export class Team extends TenantEntity {
  @Column() name: string;
  @Column('uuid', { nullable: true }) orgUnitId: string | null;
  @ManyToOne(() => OrgUnit, { nullable: true, onDelete: 'SET NULL' }) @JoinColumn({ name: 'org_unit_id' }) orgUnit?: OrgUnit;
  @Column('uuid', { nullable: true }) managerId: string | null;
}

@Entity('territories')
@Index(['organizationId', 'name'], { unique: true })
export class Territory extends TenantEntity {
  @Column() name: string;
  /** Two-letter state codes */
  @Column('text', { array: true, default: '{}' }) states: string[];
  /** ZIP codes or ZIP prefixes (e.g. "326", "32607") */
  @Column('text', { array: true, default: '{}' }) zipPrefixes: string[];
  @Column('uuid', { nullable: true }) teamId: string | null;
  @ManyToOne(() => Team, { nullable: true, onDelete: 'SET NULL' }) @JoinColumn({ name: 'team_id' }) team?: Team;
}

@Entity('users')
export class User extends TenantEntity {
  @Index({ unique: true }) @Column() email: string;
  @Column({ select: false }) passwordHash: string;
  @Column() firstName: string;
  @Column() lastName: string;
  @Column({ type: 'varchar', nullable: true }) phone: string | null;
  @Column({ type: 'varchar', default: 'America/New_York' }) timezone: string;
  @Column({ type: 'varchar', default: 'active' }) status: 'active' | 'invited' | 'disabled';
  @Column('uuid', { nullable: true }) teamId: string | null;
  @ManyToOne(() => Team, { nullable: true, onDelete: 'SET NULL' }) @JoinColumn({ name: 'team_id' }) team?: Team;
  @Column('uuid', { nullable: true }) territoryId: string | null;
  @ManyToOne(() => Territory, { nullable: true, onDelete: 'SET NULL' }) @JoinColumn({ name: 'territory_id' }) territory?: Territory;
  /** Eligible for automatic lead distribution */
  @Column({ default: false }) receivesLeads: boolean;
  @Column({ default: false }) mfaEnabled: boolean;
  @Column({ type: 'text', nullable: true, select: false }) mfaSecretEnc: string | null;
  @Column({ type: 'timestamptz', nullable: true }) lastLoginAt: Date | null;
  @Column('int', { default: 0 }) failedLoginCount: number;
  @Column({ type: 'timestamptz', nullable: true }) lockedUntil: Date | null;
  @ManyToMany(() => Role)
  @JoinTable({ name: 'user_roles', joinColumn: { name: 'user_id' }, inverseJoinColumn: { name: 'role_id' } })
  roles?: Role[];

  get fullName() {
    return `${this.firstName} ${this.lastName}`;
  }
}

@Entity('user_sessions')
export class UserSession extends TenantEntity {
  @Index() @Column('uuid') userId: string;
  @ManyToOne(() => User, { onDelete: 'CASCADE' }) @JoinColumn({ name: 'user_id' }) user?: User;
  @Index({ unique: true }) @Column() refreshTokenHash: string;
  /** All rotated tokens of one login share a family; reuse of a rotated token revokes the family. */
  @Index() @Column('uuid') familyId: string;
  @Column({ type: 'timestamptz' }) expiresAt: Date;
  @Column({ type: 'timestamptz', nullable: true }) revokedAt: Date | null;
  @Column({ type: 'timestamptz', nullable: true }) rotatedAt: Date | null;
  @Column({ type: 'varchar', nullable: true }) userAgent: string | null;
  @Column({ type: 'varchar', nullable: true }) ip: string | null;
}

/** Service API keys (e.g. Solcertain read-only pull). Stored hashed; shown once on creation. */
@Entity('api_keys')
export class ApiKey extends TenantEntity {
  @Column() name: string;
  @Column() prefix: string;
  @Index({ unique: true }) @Column() keyHash: string;
  @Column('text', { array: true, default: '{}' }) scopes: string[];
  @Column('uuid', { nullable: true }) connectionId: string | null;
  @Column({ type: 'timestamptz', nullable: true }) lastUsedAt: Date | null;
  @Column({ type: 'timestamptz', nullable: true }) revokedAt: Date | null;
  @Column({ type: 'timestamptz', nullable: true }) expiresAt: Date | null;
  @Column('uuid', { nullable: true }) createdById: string | null;
}

/** A building in a list: usage icon, name, ID and neighbourhood, current damage, last assessment status, distance. */
import { Building, Building2, Camera, Factory, Hospital, House, Landmark, Navigation, School, Store, Warehouse, type LucideIcon } from 'lucide-react-native';
import { StyleSheet, View } from 'react-native';
import { Badge, Card, DamageChip, ForwardIcon, Icon, IconTile, Row, Txt } from '@/components/ui';
import type { AssessmentStatus, FieldBuilding } from '@/lib/api';
import { formatDistance } from '@/lib/i18n';
import { useSettings } from '@/lib/settings';
import { space } from '@/lib/theme';

export const STATUS_TONE: Record<AssessmentStatus, 'neutral' | 'info' | 'success' | 'danger'> = {
  DRAFT: 'neutral',
  SUBMITTED: 'info',
  APPROVED: 'success',
  REJECTED: 'danger',
};

const USE_ICON: Record<string, LucideIcon> = {
  RESIDENTIAL: House,
  COMMERCIAL: Store,
  MIXED_USE: Building2,
  RELIGIOUS: Landmark,
  EDUCATIONAL: School,
  HEALTHCARE: Hospital,
  INDUSTRIAL: Factory,
  GOVERNMENT: Landmark,
  CULTURAL: Landmark,
  STORAGE: Warehouse,
};
export const iconForUse = (use: string | null | undefined): LucideIcon => USE_ICON[use ?? ''] ?? Building;

export function buildingName(building: { name: string | null; nameAr: string | null }, language: 'ar' | 'en', fallback: string) {
  return (language === 'ar' ? building.nameAr || building.name : building.name || building.nameAr) || fallback;
}

export function BuildingCard({ building, onPress, pick }: { building: FieldBuilding & { meters?: number | null }; onPress: () => void; pick?: boolean }) {
  const { t, colors, language } = useSettings();
  const name = buildingName(building, language, t('common.unnamed'));
  const last = building.lastAssessment;
  const meta = [building.externalId, building.district].filter(Boolean).join(' · ');
  return (
    <Card
      onPress={onPress}
      accessibilityLabel={`${name}. ${t(`enum.${building.use}` as 'enum.OTHER')}`}
      accessibilityHint={t(pick ? 'buildings.pickHintA11y' : 'buildings.openHintA11y')}
    >
      <Row gap={space.s3} align="flex-start">
        <IconTile icon={iconForUse(building.use)} tone="neutral" size={44} />
        <View style={{ flex: 1, minWidth: 0, gap: 2 }}>
          <Txt variant="body" weight="medium" numberOfLines={1}>
            {name}
          </Txt>
          <Txt variant="caption" muted numberOfLines={1}>
            {t(`enum.${building.use}` as 'enum.OTHER')}
            {meta ? ` · ${meta}` : ''}
          </Txt>
        </View>
        {pick ? (
          <View style={[styles.pick, { backgroundColor: colors.accentTint }]}>
            <Icon icon={Camera} size={18} color={colors.accentText} />
          </View>
        ) : (
          <Icon icon={ForwardIcon} mirror size={18} color={colors.subtle} />
        )}
      </Row>
      <Row gap={space.s2} wrap>
        <DamageChip value={building.damagePercent} />
        {last && <Badge tone={STATUS_TONE[last.status]} label={t(`status.${last.status}`)} />}
        {building.pendingReview && !building.pendingReview.mine && !last && <Badge tone="info" label={t('buildings.pendingReview')} />}
        <View style={{ flex: 1 }} />
        {building.meters != null && (
          <Row gap={space.s1}>
            <Icon icon={Navigation} size={14} color={colors.muted} />
            <Txt variant="caption" muted tabular>
              {formatDistance(building.meters, language)}
            </Txt>
          </Row>
        )}
      </Row>
    </Card>
  );
}

const styles = StyleSheet.create({
  pick: { width: 36, height: 36, borderRadius: 18, alignItems: 'center', justifyContent: 'center' },
});

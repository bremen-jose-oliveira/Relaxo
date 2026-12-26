import { useState, useCallback, useMemo } from 'react';
import {
  View,
  Text,
  StyleSheet,
  TextInput,
  Alert,
  ScrollView,
  Pressable,
  Platform,
  Linking,
  Switch,
} from 'react-native';
import { SafeAreaView } from 'react-native-safe-area-context';
import { router, type Href } from 'expo-router';
import { AppleSignInButton } from '@/components/AppleSignInButton';
import * as DocumentPicker from 'expo-document-picker';
import * as FileSystem from 'expo-file-system/legacy';
import { Colors, spacing, touchTarget } from '@/constants/Colors';
import { SUPPORT_EMAIL, IMPRESSUM_URL, supportMailtoUrl } from '@/constants/legal';
import { useColorScheme } from '@/components/useColorScheme';
import { BigButton } from '@/components/BigButton';
import { Card, InfoRow } from '@/components/Card';
import { ImportPreviewModal } from '@/components/ImportPreviewModal';
import type { AppLocale } from '@/types';
import { formatTime } from '@/lib/dateUtils';
import { useTranslation } from '@/lib/i18n';
import {
  prepareImportFromCsv,
  buildImportPreview,
  extractBabyProfileFromCsv,
  type ColumnMapping,
  type ImportPreview,
  type ParsedCsv,
  type AutoDetectResult,
} from '@/lib/importNapper';
import {
  buildExportFilename,
  exportCareDataToCsv,
  getExportSummary,
} from '@/lib/exportCareData';
import { shareCsvFile } from '@/lib/shareCsvFile';
import {
  checkAndDownloadUpdate,
  getAppVersionInfo,
  openLatestBuildInstall,
  exitAppAfterInstallTrigger,
  reloadWithLatestUpdate,
} from '@/lib/appUpdates';
import { useAppStore, useActiveBaby } from '@/store/useAppStore';
import { useAuthStore } from '@/store/useAuthStore';
import { newId } from '@/lib/newId';

export default function SettingsScreen() {
  const scheme = useColorScheme() ?? 'light';
  const colors = Colors[scheme];

  const setLocale = useAppStore((s) => s.setLocale);
  const locale = useAppStore((s) => s.locale);
  const productPrefs = useAppStore((s) => s.productPrefs);
  const setProductPrefs = useAppStore((s) => s.setProductPrefs);
  const t = useTranslation(locale);
  const importCareEvents = useAppStore((s) => s.importCareEvents);
  const initialize = useAppStore((s) => s.initialize);
  const events = useAppStore((s) => s.events);
  const sleepPauses = useAppStore((s) => s.sleepPauses);
  const feedings = useAppStore((s) => s.feedings);
  const diapers = useAppStore((s) => s.diapers);
  const baths = useAppStore((s) => s.baths);
  const wakes = useAppStore((s) => s.wakes);
  const baby = useActiveBaby();

  const authConfigured = useAuthStore((s) => s.configured);
  const appleAvailable = useAuthStore((s) => s.appleAvailable);
  const authUser = useAuthStore((s) => s.user);
  const inviteCode = useAuthStore((s) => s.inviteCode);
  const householdId = useAuthStore((s) => s.householdId);
  const householdName = useAuthStore((s) => s.householdName);
  const lastSyncedAt = useAuthStore((s) => s.lastSyncedAt);
  const isSigningIn = useAuthStore((s) => s.isSigningIn);
  const isSyncing = useAuthStore((s) => s.isSyncing);
  const lastSyncError = useAuthStore((s) => s.lastSyncError);
  const signInApple = useAuthStore((s) => s.signInApple);
  const signOutCloud = useAuthStore((s) => s.signOut);
  const createHousehold = useAuthStore((s) => s.createHousehold);
  const syncNow = useAuthStore((s) => s.syncNow);
  const joinWithCode = useAuthStore((s) => s.joinWithCode);
  const wipeLocalData = useAppStore((s) => s.wipeLocalData);
  const deleteAccount = useAuthStore((s) => s.deleteAccount);

  const [importModalVisible, setImportModalVisible] = useState(false);
  const [parsedCsv, setParsedCsv] = useState<ParsedCsv | null>(null);
  const [autoDetect, setAutoDetect] = useState<AutoDetectResult | null>(null);
  const [importPreview, setImportPreview] = useState<ImportPreview | null>(null);
  const [manualMapping, setManualMapping] = useState<Partial<ColumnMapping>>({});
  const [importing, setImporting] = useState(false);
  const [exporting, setExporting] = useState(false);
  const [checkingUpdates, setCheckingUpdates] = useState(false);
  const [openingBuilds, setOpeningBuilds] = useState(false);
  const [joinCode, setJoinCode] = useState('');
  const [newHouseholdName, setNewHouseholdName] = useState('');
  const [importBabyId, setImportBabyId] = useState<string | null>(null);
  const [showJoinOther, setShowJoinOther] = useState(false);

  const versionInfo = useMemo(() => getAppVersionInfo(), []);
  const showInstallLatestBuild =
    __DEV__ || versionInfo.channel === 'preview' || versionInfo.channel === 'development';

  const resetImportState = useCallback(() => {
    setParsedCsv(null);
    setAutoDetect(null);
    setImportPreview(null);
    setManualMapping({});
    setImporting(false);
    setImportBabyId(null);
  }, []);

  const exportSummary = useMemo(() => {
    if (!baby) return null;
    return getExportSummary({
      baby,
      events,
      sleepPauses,
      feedings,
      diapers,
      baths,
      wakes,
    });
  }, [baby, events, sleepPauses, feedings, diapers, baths, wakes]);

  const handleExport = async () => {
    if (!baby) {
      Alert.alert(t('alerts.profileRequired'), t('alerts.profileRequiredExport'));
      return;
    }

    const summary = getExportSummary({
      baby,
      events,
      sleepPauses,
      feedings,
      diapers,
      baths,
      wakes,
    });

    if (summary.total === 0) {
      Alert.alert(t('alerts.nothingToExport'), t('alerts.nothingToExportMsg'));
      return;
    }

    setExporting(true);
    try {
      const csv = exportCareDataToCsv({
        baby,
        events,
        sleepPauses,
        feedings,
        diapers,
        baths,
        wakes,
      });
      const filename = buildExportFilename(baby.name);
      await shareCsvFile(csv, filename);
    } catch (err) {
      Alert.alert(
        t('alerts.exportFailed'),
        err instanceof Error ? err.message : t('alerts.exportFailed')
      );
    } finally {
      setExporting(false);
    }
  };

  const handleImportData = async () => {
    try {
      const result = await DocumentPicker.getDocumentAsync({
        type: ['text/csv', 'text/comma-separated-values', 'application/csv', '*/*'],
        copyToCacheDirectory: true,
      });

      if (result.canceled || !result.assets?.[0]) return;

      const asset = result.assets[0];
      const csvText = await FileSystem.readAsStringAsync(asset.uri);

      const targetBabyId = baby?.id ?? newId();
      setImportBabyId(targetBabyId);
      const prepared = prepareImportFromCsv(csvText, targetBabyId);

      setParsedCsv(prepared.parsed);
      setAutoDetect(prepared.autoDetect);
      setManualMapping(prepared.autoDetect.mapping);
      setImportPreview(prepared.preview ?? null);
      setImportModalVisible(true);
    } catch (err) {
      Alert.alert(
        'Import failed',
        err instanceof Error ? err.message : 'Could not read the selected file.'
      );
    }
  };

  const handleBuildPreview = (mapping: ColumnMapping) => {
    if (!parsedCsv || !importBabyId) return;
    const babyProfile = extractBabyProfileFromCsv(parsedCsv);
    const preview = buildImportPreview(
      parsedCsv,
      mapping,
      importBabyId,
      'manual',
      new Date(),
      babyProfile
    );
    setImportPreview(preview);
  };

  const handleConfirmImport = async () => {
    if (!importPreview) return;

    setImporting(true);
    try {
      const result = await importCareEvents(importPreview, {
        babyName: baby?.name?.trim() || undefined,
      });
      setImportModalVisible(false);
      resetImportState();
      await initialize();

      const profile = importPreview.babyProfile ?? { name: null, birthDate: null };
      let createdNote = '';
      if (result.createdBaby) {
        const usedName = profile.name?.trim() || baby?.name?.trim() || 'Baby';
        const usedBirth =
          profile.birthDate ??
          'earliest imported event (adjust on Profile if needed)';
        createdNote = ` Baby profile created as “${usedName}”, birth date ${usedBirth}.`;
      }

      Alert.alert(
        'Import complete',
        `${result.sleepAdded} sleep, ${result.feedingAdded} feeding, ${result.diaperAdded} diaper, ${result.bathAdded} bath, ${result.wakeAdded} wake added. ${result.duplicatesSkipped} duplicates skipped, ${result.failedSkipped} rows skipped.${createdNote}`
      );
    } catch (err) {
      Alert.alert(
        'Import failed',
        err instanceof Error ? err.message : 'Something went wrong during import.'
      );
    } finally {
      setImporting(false);
    }
  };

  const handleCloseImport = () => {
    setImportModalVisible(false);
    resetImportState();
  };

  const handleSignInApple = async () => {
    const result = await signInApple();
    if (!result.ok) {
      if (result.error === 'canceled') return;
      Alert.alert(t('profile.syncFailed'), result.error ?? t('profile.syncFailed'));
      return;
    }
    await initialize();
    const hasHousehold = Boolean(useAuthStore.getState().householdId);
    if (hasHousehold) {
      Alert.alert(t('profile.syncDone'));
    } else {
      Alert.alert(t('profile.cloudSync'), t('profile.signedInChooseHousehold'));
    }
  };

  const handleSyncNow = async () => {
    try {
      const result = await syncNow();
      if (!result.ok) {
        Alert.alert(t('profile.syncFailed'), result.error ?? t('profile.syncFailed'));
        return;
      }
      await initialize();
      const pushed = result.pushed ?? 0;
      const pulled = result.pulled ?? 0;
      Alert.alert(
        t('profile.syncDone'),
        pushed === 0 && pulled === 0
          ? t('profile.syncUpToDate')
          : t('profile.syncCounts', { pushed, pulled })
      );
    } catch (err) {
      const message = err instanceof Error ? err.message : t('profile.syncFailed');
      Alert.alert(t('profile.syncFailed'), message);
    }
  };

  const handleCreateHousehold = async () => {
    const trimmed = newHouseholdName.trim();
    if (!trimmed) {
      Alert.alert(t('profile.householdNameRequired'));
      return;
    }
    const result = await createHousehold(trimmed);
    if (!result.ok) {
      Alert.alert(t('profile.syncFailed'), result.error ?? t('profile.syncFailed'));
      return;
    }
    setNewHouseholdName('');
    if (useAppStore.getState().babies.length > 0) {
      const sync = await syncNow();
      if (sync.ok) await initialize();
    }
    Alert.alert(t('profile.householdCreated'), t('profile.householdCreatedMsg'));
  };

  const handleJoinHousehold = async () => {
    const result = await joinWithCode(joinCode);
    if (!result.ok) {
      Alert.alert(t('profile.syncFailed'), result.error ?? t('profile.syncFailed'));
      return;
    }
    setJoinCode('');
    await initialize();
    const count = useAppStore.getState().babies.length;
    Alert.alert(
      t('profile.syncDone'),
      count > 0
        ? t('profile.joinLoadedBabies', { count })
        : t('profile.joinNoBabiesYet')
    );
  };

  const handleSignOutCloud = async () => {
    await signOutCloud();
  };

  const handleContactSupport = async () => {
    const url = supportMailtoUrl();
    try {
      const can = await Linking.canOpenURL(url);
      if (!can) {
        Alert.alert(t('legal.supportFailed', { email: SUPPORT_EMAIL }));
        return;
      }
      await Linking.openURL(url);
    } catch {
      Alert.alert(t('legal.supportFailed', { email: SUPPORT_EMAIL }));
    }
  };

  const handleOpenImpressum = async () => {
    try {
      await Linking.openURL(IMPRESSUM_URL);
    } catch {
      Alert.alert(t('legal.impressumFailed', { url: IMPRESSUM_URL }));
    }
  };

  const runWipeLocal = async () => {
    try {
      await wipeLocalData();
      Alert.alert(t('dataPrivacy.wiped'));
    } catch (e) {
      Alert.alert(
        t('dataPrivacy.deleteFailed'),
        e instanceof Error ? e.message : undefined
      );
    }
  };

  const handleWipeLocal = () => {
    Alert.alert(t('dataPrivacy.wipeLocalConfirmTitle'), t('dataPrivacy.wipeLocalConfirmMsg'), [
      { text: t('dataPrivacy.cancel'), style: 'cancel' },
      {
        text: t('dataPrivacy.exportFirst'),
        onPress: () => {
          void handleExport();
        },
      },
      {
        text: t('dataPrivacy.wipeLocalConfirm'),
        style: 'destructive',
        onPress: () => {
          void runWipeLocal();
        },
      },
    ]);
  };

  const runDeleteAccount = async () => {
    const result = await deleteAccount();
    if (!result.ok) {
      Alert.alert(t('dataPrivacy.deleteFailed'), result.error);
      return;
    }
    Alert.alert(t('dataPrivacy.accountDeleted'));
  };

  const handleDeleteAccount = () => {
    Alert.alert(
      t('dataPrivacy.deleteAccountConfirmTitle'),
      t('dataPrivacy.deleteAccountConfirmMsg'),
      [
        { text: t('dataPrivacy.cancel'), style: 'cancel' },
        {
          text: t('dataPrivacy.exportFirst'),
          onPress: () => {
            void handleExport();
          },
        },
        {
          text: t('dataPrivacy.deleteAccountConfirm'),
          style: 'destructive',
          onPress: () => {
            void runDeleteAccount();
          },
        },
      ]
    );
  };

  const handleCheckUpdates = async () => {
    setCheckingUpdates(true);
    try {
      const outcome = await checkAndDownloadUpdate();
      if (outcome.status === 'unsupported') {
        Alert.alert(t('alerts.updatesUnsupported'), t('alerts.updatesUnsupportedMsg'));
        return;
      }
      if (outcome.status === 'up_to_date') {
        Alert.alert(t('alerts.updatesUpToDate'), t('alerts.updatesUpToDateMsg'));
        return;
      }
      if (outcome.status === 'error') {
        Alert.alert(t('alerts.updatesFailed'), outcome.message);
        return;
      }
      Alert.alert(t('alerts.updatesDownloaded'), t('alerts.updatesDownloadedMsg'), [
        { text: t('alerts.updatesLater'), style: 'cancel' },
        {
          text: t('alerts.updatesRestart'),
          onPress: () => {
            void reloadWithLatestUpdate();
          },
        },
      ]);
    } finally {
      setCheckingUpdates(false);
    }
  };

  const handleOpenBuilds = () => {
    Alert.alert(t('alerts.installBuildTitle'), t('alerts.installBuildMsg'), [
      { text: t('common.cancel'), style: 'cancel' },
      {
        text: t('alerts.installBuildConfirm'),
        onPress: () => {
          void (async () => {
            setOpeningBuilds(true);
            try {
              const outcome = await openLatestBuildInstall();
              if (outcome.status === 'no_build') {
                Alert.alert(t('alerts.noPreviewBuild'), t('alerts.noPreviewBuildMsg'));
                return;
              }
              if (outcome.status === 'error') {
                Alert.alert(t('alerts.updatesFailed'), outcome.message);
                return;
              }
              setTimeout(() => {
                exitAppAfterInstallTrigger();
              }, 900);
            } finally {
              setOpeningBuilds(false);
            }
          })();
        },
      },
    ]);
  };

  return (
    <SafeAreaView
      style={[styles.container, { backgroundColor: colors.background }]}
      edges={['bottom']}>
      <ScrollView contentContainerStyle={styles.content}>
        <Text style={[styles.subtitle, { color: colors.textSecondary }]}>
          {t('settings.subtitle')}
        </Text>

        <Card style={styles.formCard}>
          <Text style={[styles.sectionTitle, { color: colors.text, marginBottom: spacing.sm }]}>
            {t('profile.app')}
          </Text>
          <Text style={[styles.label, { color: colors.textSecondary }]}>
            {t('profile.language')}
          </Text>
          <View style={styles.modeRow}>
            {(
              [
                ['system', t('profile.langSystem')],
                ['en', t('profile.langEn')],
                ['de', t('profile.langDe')],
              ] as const
            ).map(([code, label]) => (
              <Pressable
                key={code}
                onPress={() => setLocale(code as AppLocale)}
                style={[
                  styles.modeChip,
                  {
                    backgroundColor: locale === code ? colors.tint : colors.card,
                    borderColor: colors.border,
                  },
                ]}>
                <Text
                  style={{
                    color: locale === code ? '#FFF' : colors.text,
                    fontWeight: '700',
                    fontSize: 13,
                  }}>
                  {label}
                </Text>
              </Pressable>
            ))}
          </View>
          <InfoRow label={t('profile.appVersion')} value={versionInfo.appVersion} />
          {versionInfo.channel ? (
            <InfoRow label={t('profile.updateChannel')} value={versionInfo.channel} />
          ) : null}
          <BigButton
            title={checkingUpdates ? t('profile.checkingUpdates') : t('profile.checkUpdates')}
            onPress={handleCheckUpdates}
            loading={checkingUpdates}
            disabled={checkingUpdates}
            style={{ marginTop: spacing.sm, marginBottom: spacing.sm }}
          />
          {showInstallLatestBuild ? (
            <>
              <Text style={[styles.importHint, { color: colors.textSecondary }]}>
                {t('profile.downloadBuildHint')}
              </Text>
              <BigButton
                title={t('profile.downloadBuild')}
                variant="secondary"
                onPress={handleOpenBuilds}
                loading={openingBuilds}
                disabled={openingBuilds}
              />
            </>
          ) : null}
        </Card>

        <Card style={styles.formCard}>
          <Text style={[styles.sectionTitle, { color: colors.text, marginBottom: spacing.sm }]}>
            {t('settings.sleepPromptsTitle')}
          </Text>
          <Text style={[styles.importHint, { color: colors.textSecondary }]}>
            {t('settings.sleepPromptsHint')}
          </Text>
          {(
            [
              ['askSleepContext', t('settings.askSleepContext')],
              ['askNapExtension', t('settings.askNapExtension')],
              ['promptPendingSleepContext', t('settings.promptPendingSleepContext')],
            ] as const
          ).map(([key, label]) => (
            <View key={key} style={styles.prefRow}>
              <Text style={[styles.prefLabel, { color: colors.text }]}>{label}</Text>
              <Switch
                value={productPrefs[key]}
                onValueChange={(v) => void setProductPrefs({ [key]: v })}
              />
            </View>
          ))}
          <Text
            style={[
              styles.sectionTitle,
              { color: colors.text, marginTop: spacing.md, marginBottom: spacing.sm },
            ]}>
            {t('settings.homeDisplayTitle')}
          </Text>
          {(
            [
              ['showDayContextChips', t('settings.showDayContextChips')],
              ['showCalmNudges', t('settings.showCalmNudges')],
              ['showSleepPrediction', t('settings.showSleepPrediction')],
            ] as const
          ).map(([key, label]) => (
            <View key={key} style={styles.prefRow}>
              <Text style={[styles.prefLabel, { color: colors.text }]}>{label}</Text>
              <Switch
                value={productPrefs[key]}
                onValueChange={(v) => void setProductPrefs({ [key]: v })}
              />
            </View>
          ))}
        </Card>

        <Text style={[styles.sectionTitle, { color: colors.text }]}>
          {t('profile.cloudSync')}
        </Text>
        <Text style={[styles.importHint, { color: colors.textSecondary }]}>
          {authConfigured ? t('profile.cloudSyncHint') : t('profile.cloudNotConfigured')}
        </Text>

        {authConfigured ? (
          <Card style={{ marginBottom: spacing.lg }}>
            {authUser ? (
              <>
                <Text style={[styles.exportSummary, { color: colors.text }]}>
                  {t('profile.signedInAs', {
                    email: authUser.email ?? authUser.id.slice(0, 8),
                  })}
                </Text>
                {householdId && inviteCode ? (
                  <>
                    <Text style={[styles.importHint, { color: colors.textSecondary }]}>
                      {lastSyncedAt
                        ? t('profile.lastSynced', {
                            time: formatTime(new Date(lastSyncedAt)),
                          })
                        : t('profile.neverSynced')}
                    </Text>
                    {householdName ? (
                      <InfoRow label={t('profile.householdName')} value={householdName} />
                    ) : null}
                    <InfoRow label={t('profile.inviteCode')} value={inviteCode} />
                    <Text
                      style={[
                        styles.importHint,
                        { color: colors.textSecondary, marginBottom: spacing.sm },
                      ]}>
                      {t('profile.inviteCodeHint')}
                    </Text>
                    <BigButton
                      title={isSyncing ? t('profile.syncing') : t('profile.syncNow')}
                      onPress={handleSyncNow}
                      loading={isSyncing}
                      disabled={isSyncing}
                      style={{ marginBottom: spacing.sm }}
                    />
                    {lastSyncError ? (
                      <Text
                        style={[
                          styles.importHint,
                          { color: colors.danger, marginBottom: spacing.sm },
                        ]}>
                        {lastSyncError}
                      </Text>
                    ) : null}
                  </>
                ) : (
                  <>
                    <Text
                      style={[
                        styles.importHint,
                        { color: colors.textSecondary, marginBottom: spacing.sm },
                      ]}>
                      {t('profile.noHouseholdYet')}
                    </Text>
                    <Text
                      style={[
                        styles.label,
                        { color: colors.textSecondary, marginBottom: spacing.xs },
                      ]}>
                      {t('profile.householdName')}
                    </Text>
                    <TextInput
                      value={newHouseholdName}
                      onChangeText={setNewHouseholdName}
                      placeholder={t('profile.householdNamePlaceholder')}
                      placeholderTextColor={colors.textSecondary}
                      style={[
                        styles.input,
                        {
                          color: colors.text,
                          borderColor: colors.border,
                          backgroundColor: colors.card,
                          marginBottom: spacing.sm,
                        },
                      ]}
                    />
                    <BigButton
                      title={
                        isSyncing
                          ? t('profile.creatingHousehold')
                          : t('profile.createHousehold')
                      }
                      onPress={handleCreateHousehold}
                      loading={isSyncing}
                      disabled={isSyncing || !newHouseholdName.trim()}
                      style={{ marginBottom: spacing.sm }}
                    />
                  </>
                )}
                {householdId && inviteCode && !showJoinOther ? (
                  <Pressable
                    onPress={() => setShowJoinOther(true)}
                    style={{ marginBottom: spacing.sm, paddingVertical: spacing.sm }}>
                    <Text style={{ color: colors.tint, fontWeight: '600', fontSize: 15 }}>
                      {t('profile.switchOrJoinHousehold')}
                    </Text>
                  </Pressable>
                ) : (
                  <>
                    {householdId && inviteCode ? (
                      <Pressable
                        onPress={() => {
                          setShowJoinOther(false);
                          setJoinCode('');
                        }}
                        style={{ marginBottom: spacing.sm, paddingVertical: spacing.xs }}>
                        <Text style={{ color: colors.textSecondary, fontWeight: '600', fontSize: 14 }}>
                          {t('profile.hideJoinHousehold')}
                        </Text>
                      </Pressable>
                    ) : null}
                    <Text
                      style={[
                        styles.label,
                        { color: colors.textSecondary, marginBottom: spacing.xs },
                      ]}>
                      {t('profile.joinHousehold')}
                    </Text>
                    <TextInput
                      value={joinCode}
                      onChangeText={setJoinCode}
                      placeholder={t('profile.joinCodePlaceholder')}
                      placeholderTextColor={colors.textSecondary}
                      autoCapitalize="characters"
                      style={[
                        styles.input,
                        {
                          color: colors.text,
                          borderColor: colors.border,
                          backgroundColor: colors.card,
                          marginBottom: spacing.sm,
                        },
                      ]}
                    />
                    <BigButton
                      title={t('profile.join')}
                      variant="secondary"
                      onPress={handleJoinHousehold}
                      disabled={isSyncing || joinCode.trim().length < 6}
                      style={{ marginBottom: spacing.sm }}
                    />
                  </>
                )}
                <BigButton
                  title={t('profile.signOut')}
                  variant="secondary"
                  onPress={handleSignOutCloud}
                />
              </>
            ) : Platform.OS === 'ios' && appleAvailable ? (
              <AppleSignInButton
                label={t('profile.signInApple')}
                loading={isSigningIn}
                onPress={() => {
                  if (!isSigningIn) void handleSignInApple();
                }}
              />
            ) : (
              <Text style={[styles.importHint, { color: colors.textSecondary }]}>
                {t('profile.appleOnlyIos')}
              </Text>
            )}
          </Card>
        ) : null}

        <Text style={[styles.sectionTitle, { color: colors.text }]}>{t('profile.data')}</Text>
        <Text style={[styles.importHint, { color: colors.textSecondary }]}>
          {baby ? t('profile.dataHint') : t('profile.dataHintNoProfile')}
        </Text>
        {exportSummary && exportSummary.total > 0 ? (
          <Text style={[styles.exportSummary, { color: colors.textSecondary }]}>
            {t('profile.exportReady', {
              total: exportSummary.total,
              sleep: exportSummary.sleep,
              feeds: exportSummary.feedings,
              diapers: exportSummary.diapers,
              baths: exportSummary.baths,
              wakes: exportSummary.wakes,
            })}
          </Text>
        ) : null}
        {baby ? (
          <BigButton
            title={exporting ? t('profile.exporting') : t('profile.exportCsv')}
            onPress={handleExport}
            loading={exporting}
            disabled={exporting || !exportSummary?.total}
            style={{ marginBottom: spacing.sm }}
          />
        ) : null}
        <BigButton
          title={t('profile.importData')}
          variant="secondary"
          onPress={handleImportData}
          style={{ marginBottom: spacing.lg }}
        />

        <Text style={[styles.sectionTitle, { color: colors.text }]}>
          {t('legal.sectionTitle')}
        </Text>
        <Text style={[styles.importHint, { color: colors.textSecondary }]}>
          {t('legal.medicalDisclaimer')}
        </Text>
        <Card style={{ marginBottom: spacing.lg }}>
          <BigButton
            title={t('legal.privacy')}
            variant="secondary"
            onPress={() => router.push('/legal/privacy' as Href)}
            style={{ marginBottom: spacing.sm }}
          />
          <BigButton
            title={t('legal.terms')}
            variant="secondary"
            onPress={() => router.push('/legal/terms' as Href)}
            style={{ marginBottom: spacing.sm }}
          />
          <BigButton
            title={t('legal.impressum')}
            variant="secondary"
            onPress={handleOpenImpressum}
            style={{ marginBottom: spacing.sm }}
          />
          <BigButton title={t('legal.contactSupport')} onPress={handleContactSupport} />
        </Card>

        <Text style={[styles.sectionTitle, { color: colors.text }]}>
          {t('dataPrivacy.sectionTitle')}
        </Text>
        <Text style={[styles.importHint, { color: colors.textSecondary }]}>
          {t('dataPrivacy.wipeLocalHint')}
        </Text>
        <BigButton
          title={t('dataPrivacy.wipeLocal')}
          variant="danger"
          onPress={handleWipeLocal}
          style={{ marginBottom: spacing.md }}
        />
        {authUser ? (
          <>
            <Text style={[styles.importHint, { color: colors.textSecondary }]}>
              {t('dataPrivacy.deleteAccountHint')}
            </Text>
            <BigButton
              title={t('dataPrivacy.deleteAccount')}
              variant="danger"
              onPress={handleDeleteAccount}
              loading={isSyncing}
              disabled={isSyncing}
              style={{ marginBottom: spacing.lg }}
            />
          </>
        ) : null}
      </ScrollView>

      <ImportPreviewModal
        visible={importModalVisible}
        parsed={parsedCsv}
        autoDetect={autoDetect}
        preview={importPreview}
        manualMapping={manualMapping}
        importing={importing}
        onManualMappingChange={setManualMapping}
        onBuildPreview={handleBuildPreview}
        onConfirmImport={handleConfirmImport}
        onClose={handleCloseImport}
      />
    </SafeAreaView>
  );
}

const styles = StyleSheet.create({
  container: { flex: 1 },
  content: { padding: spacing.lg, paddingBottom: spacing.xxl },
  title: { fontSize: 28, fontWeight: '700' },
  subtitle: { fontSize: 15, marginTop: spacing.xs, marginBottom: spacing.lg },
  formCard: { marginBottom: spacing.md },
  sectionTitle: { fontSize: 18, fontWeight: '700', marginBottom: spacing.xs },
  importHint: { fontSize: 14, lineHeight: 20, marginBottom: spacing.md },
  exportSummary: { fontSize: 13, lineHeight: 18, marginBottom: spacing.sm },
  label: { fontSize: 14, fontWeight: '500', marginBottom: spacing.xs },
  prefRow: {
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'space-between',
    gap: spacing.md,
    minHeight: touchTarget.minHeight,
    marginBottom: spacing.sm,
  },
  prefLabel: { flex: 1, fontSize: 15, fontWeight: '600' },
  input: {
    fontSize: 18,
    borderWidth: 1.5,
    borderRadius: 14,
    paddingHorizontal: spacing.md,
    minHeight: touchTarget.minHeight,
  },
  modeRow: { flexDirection: 'row', gap: spacing.sm, marginBottom: spacing.md },
  modeChip: {
    flex: 1,
    minHeight: touchTarget.minHeight,
    alignItems: 'center',
    justifyContent: 'center',
    borderRadius: 14,
    borderWidth: 1,
  },
});

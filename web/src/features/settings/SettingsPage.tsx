import { Select } from '../../components/Select';
import { PageHeader, Section } from '../../components/Page';
import { useSettings } from '../../api/settings';
import type { Me } from '../../api/me';
import { ErrorText } from '../../components/ErrorText';
import { themeStore, type Theme } from '../../state/theme';
import { AddCredentials } from '../credentials/AddCredentials';
import { SavedCredentials } from '../credentials/SavedCredentials';
import { ColumnPresets } from './ColumnPresets';
import { NewTokenBox } from './NewTokenBox';
import { WatchIdleSetting } from './WatchIdleSetting';

/** The user's own settings: appearance, live updates, columns and credentials. There are no admin settings here. */
export function SettingsPage({ me }: { me: Me }) {
  const { settings, update, error } = useSettings();
  const setTheme = (theme: Theme) => {
    themeStore.getState().setTheme(theme);
    void update((s) => ({ ...s, theme }));
  };
  return (
    <>
      <PageHeader title="Settings" />
      <div className="kl-stack kl-narrow">
        <ErrorText message={error} />
        {settings && (
          <>
            <Section card title="Appearance">
              <Select
                label="Theme"
                w={220}
                value={settings.theme}
                onChange={(v) => setTheme(v as Theme)}
                options={[
                  { value: 'system', label: 'System' },
                  { value: 'light', label: 'Light' },
                  { value: 'dark', label: 'Dark' },
                ]}
              />
            </Section>
            <Section card title="Live updates">
              <WatchIdleSetting
                seconds={settings.watchIdleSeconds}
                onChange={(watchIdleSeconds) => void update((s) => ({ ...s, watchIdleSeconds }))}
              />
            </Section>
            <Section card title="Columns">
              <ColumnPresets
                presets={settings.columnPresets}
                onChange={(columnPresets) => void update((s) => ({ ...s, columnPresets }))}
              />
            </Section>
          </>
        )}
        {me.features.vault && <NewTokenBox />}
        <AddCredentials features={me.features} />
        <SavedCredentials />
      </div>
    </>
  );
}

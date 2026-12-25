import { Group, Paper, SimpleGrid, Stack, Text } from '@mantine/core';
import { Button } from '../components/Button';
import { Field } from '../components/Field';
import { Checkbox, Select } from '../components/Select';

const ignore = () => undefined;

/** Form fields in two forms the app has (adding credentials, scaling), and in a list's toolbar. */
export function FormSheet() {
  return (
    <SimpleGrid cols={2} spacing="lg">
      <Paper withBorder p="lg">
        <Text fw={600} mb="md">
          Add cluster credentials
        </Text>
        <Stack gap="md">
          <Field label="Name" hint="Shown in the cluster rail." defaultValue="prod" />
          <Field
            label="Vault token"
            type="password"
            defaultValue="hvs.expired"
            error="Vault rejected this token."
          />
          <Select label="Role" value="admin" options={['admin', 'viewer']} onChange={ignore} />
          <Field label="Kubeconfig" multiline placeholder="Paste a kubeconfig with a static token" />
          <Field
            label="Server"
            hint="Read from the kubeconfig."
            defaultValue="https://prod.example:6443"
            disabled
          />
          <Checkbox label="Remember on this device" checked onChange={ignore} />
          <Group justify="flex-end" gap="sm">
            <Button>Cancel</Button>
            <Button kind="primary" type="submit">
              Add credentials
            </Button>
          </Group>
        </Stack>
      </Paper>
      <Stack gap="lg">
        <Paper withBorder p="lg">
          <Text fw={600} mb="md">
            Scale deployment web
          </Text>
          <Stack gap="md">
            <Field label="Replicas" hint="0 to 100." type="number" defaultValue="3" />
            <Field label="Replicas" type="number" defaultValue="-1" error="Must be 0 or more." />
            <Group justify="flex-end" gap="sm">
              <Button>Cancel</Button>
              <Button kind="primary">Scale</Button>
            </Group>
          </Stack>
        </Paper>
        <Paper withBorder p="lg">
          <Text fw={600} mb="md">
            In a list&apos;s toolbar
          </Text>
          <Group gap="sm">
            <Select
              label="Namespace"
              hideLabel
              w={180}
              value="shop"
              options={['default', 'shop', 'payments']}
              onChange={ignore}
            />
            <Select
              label="Status"
              hideLabel
              w={160}
              value=""
              options={[{ value: '', label: 'Any status' }]}
              onChange={ignore}
              disabled
            />
            <Checkbox label="Select all" hideLabel checked={false} indeterminate onChange={ignore} />
            <Checkbox label="Select web" hideLabel checked onChange={ignore} />
          </Group>
        </Paper>
      </Stack>
    </SimpleGrid>
  );
}

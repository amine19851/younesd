import { StyleSheet, TextInput, View, Button, Text } from 'react-native';
import { useSettingsStore } from '../store/settingsStore';
import { ThemedText } from '@/components/themed-text';
import { ThemedView } from '@/components/themed-view';
import { useState } from 'react';

export default function SettingsScreen() {
  const { serverUrl, apiToken, deviceId, setSettings, clearSettings } = useSettingsStore();
  const [url, setUrl] = useState(serverUrl || '');
  const [token, setToken] = useState(apiToken || '');
  const [devId, setDevId] = useState(deviceId || 'device-expo-1');
  const [status, setStatus] = useState<string | null>(null);

  const handleSave = () => {
    setSettings({ serverUrl: url.replace(/\/$/, ''), apiToken: token, deviceId: devId });
    setStatus('تم الحفظ بنجاح');
  };

  const handleClear = () => {
    clearSettings();
    setUrl('');
    setToken('');
    setDevId('');
    setStatus('تم مسح الإعدادات');
  };

  const testConnection = async () => {
    try {
      const formattedUrl = url.trim().replace(/\/+$/, '');
      if (!formattedUrl) {
        setStatus('يرجى إدخال رابط الخادم أولاً');
        return;
      }
      const res = await fetch(formattedUrl + '/api/mobile/health', {
        headers: token ? { Authorization: `Bearer ${token.trim()}` } : undefined,
      });
      if (res.ok) {
        setStatus('نجاح: الاتصال بالسيرفر سليم');
      } else {
        setStatus('فشل: السيرفر لا يستجيب بشكل صحيح (' + res.status + ')');
      }
    } catch {
      setStatus('خطأ: تعذر الاتصال بالسيرفر');
    }
  };

  return (
    <ThemedView style={styles.container}>
      <ThemedText type="title" style={styles.title}>
        إعدادات الربط
      </ThemedText>

      <View style={styles.form}>
        <ThemedText>رابط الخادم (Server URL):</ThemedText>
        <TextInput
          style={styles.input}
          value={url}
          onChangeText={setUrl}
          placeholder="http://192.168.1.X:5000"
          autoCapitalize="none"
          keyboardType="url"
        />

        <ThemedText>معرف الجهاز (Device ID):</ThemedText>
        <TextInput
          style={styles.input}
          value={devId}
          onChangeText={setDevId}
          placeholder="device-expo-1"
          autoCapitalize="none"
        />

        <ThemedText>رمز المصادقة (API Token):</ThemedText>
        <TextInput
          style={styles.input}
          value={token}
          onChangeText={setToken}
          placeholder="أدخل رمز المصادقة هنا"
          secureTextEntry
        />

        <View style={styles.buttons}>
          <Button title="حفظ الإعدادات" onPress={handleSave} />
          <Button title="فحص الاتصال" onPress={testConnection} color="#ff9500" />
          <Button title="مسح" onPress={handleClear} color="red" />
        </View>

        {status && <Text style={styles.status}>{status}</Text>}
      </View>
    </ThemedView>
  );
}

const styles = StyleSheet.create({
  container: {
    flex: 1,
    padding: 20,
    justifyContent: 'center',
  },
  title: {
    textAlign: 'center',
    marginBottom: 30,
  },
  form: {
    gap: 10,
  },
  input: {
    borderWidth: 1,
    borderColor: '#ccc',
    padding: 10,
    borderRadius: 5,
    backgroundColor: '#fff',
  },
  buttons: {
    flexDirection: 'row',
    justifyContent: 'space-between',
    marginTop: 20,
    gap: 10,
  },
  status: {
    marginTop: 20,
    textAlign: 'center',
    color: 'green',
    fontWeight: 'bold',
  },
});

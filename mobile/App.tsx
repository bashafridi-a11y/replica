import { StatusBar } from 'expo-status-bar';
import { SafeAreaProvider } from 'react-native-safe-area-context';
import { Editor } from './src/screens/Editor';
import { Projects } from './src/screens/Projects';
import { useStore } from './src/store';

export default function App() {
  const open = useStore((s) => !!s.project);
  return (
    <SafeAreaProvider>
      <StatusBar style="light" />
      {open ? <Editor /> : <Projects />}
    </SafeAreaProvider>
  );
}

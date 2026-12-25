/**
 * vault.ts in a browser: the browser's own storage, as it is. A page has nowhere to keep a key that whoever has the
 * computer couldn't use too. What protects the sign-in there is the device's proof (deviceKey.web.ts: a copied token
 * works nowhere else) and that a computer next to the phone is signed out by midnight.
 */
import AsyncStorage from '@react-native-async-storage/async-storage';

const vault = {
  getItem: (name: string): Promise<string | null> => AsyncStorage.getItem(name),
  setItem: (name: string, text: string): Promise<void> => AsyncStorage.setItem(name, text),
  removeItem: (name: string): Promise<void> => AsyncStorage.removeItem(name),
};
export default vault;

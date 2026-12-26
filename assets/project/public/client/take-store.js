// 录音和成绩存在这台设备的浏览器里（IndexedDB），不上传、不同步：清浏览器数据、换设备就没有了。
// 要多设备同步，只同步成绩（result）就够；录音文件大，而且是用户自己的声音，默认留在本机。
//
// 一条记录：{ id, task: 'di:riverton-commute', createdAt, seconds, blob, result, checkpoint }
const NAME = 'speaking-takes', STORE = 'takes';
let opening = null;

function open() {
  opening ??= new Promise((resolve, reject) => {
    const request = indexedDB.open(NAME, 1);
    request.onupgradeneeded = () => request.result.createObjectStore(STORE, { keyPath: 'id' });
    request.onsuccess = () => resolve(request.result);
    request.onerror = () => { opening = null; reject(new Error('这台设备的浏览器存不了录音（可能是无痕模式）。')); };
  });
  return opening;
}

async function run(mode, action) {
  const db = await open();
  return new Promise((resolve, reject) => {
    const transaction = db.transaction(STORE, mode), request = action(transaction.objectStore(STORE));
    transaction.oncomplete = () => resolve(request.result);
    transaction.onerror = transaction.onabort = () => reject(new Error('录音没有存下来，可能是空间不够。'));
  });
}

export const allTakes = async () => (await run('readonly', store => store.getAll())).sort((a, b) => b.createdAt.localeCompare(a.createdAt));
export const saveTake = take => run('readwrite', store => store.put(take));
export const deleteTake = id => run('readwrite', store => store.delete(id));

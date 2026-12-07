// 빌드 채널: 'release'(본 앱) 또는 'test'(게시 전에 설치해서 확인하는 사본).
// 사본은 앱 이름과 데이터 폴더를 따로 써서 본 앱과 함께 떠 있어도 기록이 섞이지 않는다.
// __CHANNEL__ 은 빌드 때 esbuild define 으로 들어온다(테스트 실행 중에는 없다).
export function channelInfo(name) {
  const test = name === 'test';
  return {
    channel: test ? 'test' : 'release',
    title: test ? 'Disk Cleaner 테스트' : 'Disk Cleaner',
    dataDir: test ? '.disk-cleaner-test' : '.disk-cleaner',
    versionSuffix: test ? ' 테스트' : '',
  };
}

/* global __CHANNEL__ */
export const CHANNEL = channelInfo(typeof __CHANNEL__ === 'string' ? __CHANNEL__ : undefined);

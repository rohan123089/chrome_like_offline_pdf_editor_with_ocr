package com.rohanw.kulanook;

import android.app.Activity;
import android.app.AlertDialog;
import android.content.DialogInterface;
import android.content.Intent;
import android.graphics.BitmapFactory;
import android.os.Bundle;
import android.view.View;
import android.view.ViewGroup;
import android.widget.AdapterView;
import android.widget.BaseAdapter;
import android.widget.Button;
import android.widget.ImageView;
import android.widget.ListView;
import android.widget.TextView;
import android.widget.Toast;

import java.io.File;
import java.util.ArrayList;
import java.util.List;

/** Library screen (launcher): Continue + Get new things + shelf. Sleep face is TRMNL. */
public class LibraryActivity extends Activity {
    public static final String EXTRA_ITEM_DIR = "itemDir";

    private ListView list;
    private TextView empty;
    private TextView continueDetail;
    private Button continueBtn;
    private Button sortBtn;
    private final List<BundleIndex.Item> items = new ArrayList<BundleIndex.Item>();
    private ItemAdapter adapter;
    private boolean sortRecent = true;

    @Override
    protected void onCreate(Bundle savedInstanceState) {
        super.onCreate(savedInstanceState);
        setContentView(R.layout.activity_library);
        list = (ListView) findViewById(R.id.list);
        empty = (TextView) findViewById(R.id.empty);
        continueDetail = (TextView) findViewById(R.id.continue_detail);
        continueBtn = (Button) findViewById(R.id.btn_continue);
        sortBtn = (Button) findViewById(R.id.btn_sort);
        adapter = new ItemAdapter();
        list.setAdapter(adapter);
        list.setOnItemClickListener(new AdapterView.OnItemClickListener() {
            public void onItemClick(AdapterView<?> parent, View view, int position, long id) {
                openItem(items.get(position));
            }
        });
        list.setOnItemLongClickListener(new AdapterView.OnItemLongClickListener() {
            public boolean onItemLongClick(AdapterView<?> parent, View view, int position, long id) {
                confirmRemove(items.get(position));
                return true;
            }
        });
        continueBtn.setOnClickListener(new View.OnClickListener() {
            public void onClick(View v) {
                BundleIndex.Item recent = BundleIndex.mostRecent(items);
                if (recent == null) {
                    Toast.makeText(LibraryActivity.this, R.string.no_continue, Toast.LENGTH_SHORT).show();
                    return;
                }
                openItem(recent);
            }
        });
        findViewById(R.id.btn_get_things).setOnClickListener(new View.OnClickListener() {
            public void onClick(View v) {
                startActivity(new Intent(LibraryActivity.this, GetThingsActivity.class));
            }
        });
        sortBtn.setOnClickListener(new View.OnClickListener() {
            public void onClick(View v) {
                sortRecent = !sortRecent;
                applySort();
                adapter.notifyDataSetChanged();
                sortBtn.setText(sortRecent ? R.string.sort_recent : R.string.sort_az);
            }
        });
    }

    @Override
    protected void onResume() {
        super.onResume();
        reload();
    }

    private void reload() {
        // When USB is unplugged, My Files is back — fold new USB copies into the
        // internal folder so the next plugged-in session still has them.
        KulaPaths.ingestMediaIntoInternal(this);
        items.clear();
        File root = KulaPaths.libraryRoot(this);
        items.addAll(BundleIndex.load(root));
        applySort();
        adapter.notifyDataSetChanged();
        boolean none = items.isEmpty();
        empty.setVisibility(none ? View.VISIBLE : View.GONE);
        list.setVisibility(none ? View.GONE : View.VISIBLE);
        if (none) {
            empty.setText(R.string.empty_library);
        }

        BundleIndex.Item recent = BundleIndex.mostRecent(items);
        if (recent != null) {
            continueBtn.setEnabled(true);
            continueBtn.setText(R.string.continue_reading);
            continueDetail.setVisibility(View.VISIBLE);
            continueDetail.setText(recent.title + "\n" + recent.progressLabel());
        } else {
            continueBtn.setEnabled(false);
            continueBtn.setText(R.string.continue_reading);
            continueDetail.setVisibility(View.GONE);
        }
        sortBtn.setText(sortRecent ? R.string.sort_recent : R.string.sort_az);
    }

    private void applySort() {
        if (sortRecent) {
            BundleIndex.sortByRecent(items);
        } else {
            BundleIndex.sortByTitle(items);
        }
    }

    private void openItem(BundleIndex.Item item) {
        if (item == null || item.dir == null) {
            return;
        }
        Intent intent = new Intent(this, ReaderActivity.class);
        intent.putExtra(EXTRA_ITEM_DIR, item.dir.getAbsolutePath());
        startActivity(intent);
    }

    private void confirmRemove(final BundleIndex.Item item) {
        if (item == null) {
            return;
        }
        String title = item.title != null ? item.title : "this item";
        new AlertDialog.Builder(this)
                .setTitle(R.string.remove_title)
                .setMessage(getString(R.string.remove_message, title))
                .setPositiveButton(R.string.remove_confirm, new DialogInterface.OnClickListener() {
                    public void onClick(DialogInterface dialog, int which) {
                        boolean ok = BundleIndex.removeItem(LibraryActivity.this, item);
                        if (ok) {
                            Toast.makeText(LibraryActivity.this, R.string.remove_done, Toast.LENGTH_SHORT).show();
                        } else {
                            Toast.makeText(LibraryActivity.this, R.string.remove_failed, Toast.LENGTH_SHORT).show();
                        }
                        reload();
                    }
                })
                .setNegativeButton(android.R.string.cancel, null)
                .show();
    }

    private final class ItemAdapter extends BaseAdapter {
        public int getCount() {
            return items.size();
        }

        public Object getItem(int position) {
            return items.get(position);
        }

        public long getItemId(int position) {
            return position;
        }

        public View getView(int position, View convertView, ViewGroup parent) {
            View row = convertView;
            if (row == null) {
                row = getLayoutInflater().inflate(R.layout.library_item, parent, false);
            }
            BundleIndex.Item item = items.get(position);
            TextView title = (TextView) row.findViewById(R.id.title);
            TextView progress = (TextView) row.findViewById(R.id.progress);
            ImageView cover = (ImageView) row.findViewById(R.id.cover);
            title.setText(item.title);
            progress.setText(item.progressLabel());
            File coverFile = KulaPaths.coverFile(item.dir);
            if (coverFile.isFile()) {
                try {
                    cover.setImageBitmap(BitmapFactory.decodeFile(coverFile.getAbsolutePath()));
                    cover.setVisibility(View.VISIBLE);
                } catch (Exception e) {
                    cover.setVisibility(View.GONE);
                }
            } else {
                cover.setImageBitmap(null);
                cover.setVisibility(View.GONE);
            }
            return row;
        }
    }
}
